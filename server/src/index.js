import express from "express";
import cors from "cors";
import http from "node:http";
import WebSocket, { WebSocketServer } from "ws";
import {
  addAction,
  addMessage,
  createAlert,
  getAlert,
  listActions,
  listAlerts,
  listMessages
} from "./store.js";
import { agentOnHumanMessage, agentOnNewAlert, defaultActions } from "./agent.js";

const app = express();
const PORT = process.env.PORT || 3001;
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
const wsClients = new Map();

function sendWs(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToAlert(alertId, payload) {
  const message = JSON.stringify(payload);
  for (const [client, info] of wsClients.entries()) {
    if (info.alertId === alertId && client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

function broadcastAll(payload) {
  const message = JSON.stringify(payload);
  for (const client of wsClients.keys()) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

app.use(cors());
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (req, res) => {
  res.json({ ok: true });
});

app.post("/api/webhook/alerts", async (req, res) => {
  const payload = req.body || {};
  const title =
    payload.title ||
    payload.message ||
    payload.alert ||
    payload.summary ||
    "Incoming Alert";
  const availableActions = payload.actions || defaultActions();

  const alert = createAlert({ title, payload, availableActions });
  const agentReply = await agentOnNewAlert(alert);
  addMessage(alert.id, {
    role: "agent",
    text: agentReply.text,
    meta: { suggestedActions: agentReply.suggestedActions }
  });

  broadcastAll({ type: "alert", alert });
  broadcastToAlert(alert.id, {
    type: "message",
    message: {
      role: "agent",
      alertId: alert.id,
      text: agentReply.text,
      meta: { suggestedActions: agentReply.suggestedActions },
      createdAt: new Date().toISOString()
    }
  });

  res.status(201).json({ id: alert.id });
});

app.post("/api/dev/seed", async (req, res) => {
  const payload = {
    source: "demo",
    severity: "high",
    message: "Spike in checkout failures",
    service: "payments",
    count: 42
  };

  const alert = createAlert({
    title: payload.message,
    payload,
    availableActions: defaultActions()
  });

  const agentReply = await agentOnNewAlert(alert);
  addMessage(alert.id, {
    role: "agent",
    text: agentReply.text,
    meta: { suggestedActions: agentReply.suggestedActions }
  });

  broadcastAll({ type: "alert", alert });
  broadcastToAlert(alert.id, {
    type: "message",
    message: {
      role: "agent",
      alertId: alert.id,
      text: agentReply.text,
      meta: { suggestedActions: agentReply.suggestedActions },
      createdAt: new Date().toISOString()
    }
  });

  res.status(201).json({ id: alert.id });
});

app.get("/api/alerts", (req, res) => {
  const alerts = listAlerts({ status: req.query.status });
  res.json(alerts);
});

app.get("/api/alerts/:id", (req, res) => {
  const alert = getAlert(req.params.id);
  if (!alert) {
    res.status(404).json({ error: "Alert not found" });
    return;
  }

  res.json({
    alert,
    messages: listMessages(alert.id),
    actions: listActions(alert.id)
  });
});

app.post("/api/alerts/:id/messages", async (req, res) => {
  const alert = getAlert(req.params.id);
  if (!alert) {
    res.status(404).json({ error: "Alert not found" });
    return;
  }

  const text = req.body?.text?.trim();
  if (!text) {
    res.status(400).json({ error: "Message text is required" });
    return;
  }

  const humanMessage = addMessage(alert.id, {
    role: "human",
    text
  });

  broadcastToAlert(alert.id, { type: "message", message: humanMessage });

  const history = listMessages(alert.id);
  const agentReply = await agentOnHumanMessage({ alert, text, history });
  const agentMessage = addMessage(alert.id, {
    role: "agent",
    text: agentReply.text,
    meta: { suggestedActions: agentReply.suggestedActions }
  });

  broadcastToAlert(alert.id, { type: "message", message: agentMessage });

  res.status(201).json({ human: humanMessage, agent: agentMessage });
});

app.post("/api/alerts/:id/actions", (req, res) => {
  const alert = getAlert(req.params.id);
  if (!alert) {
    res.status(404).json({ error: "Alert not found" });
    return;
  }

  const type = req.body?.type?.trim();
  const label = req.body?.label?.trim();
  const payload = req.body?.payload ?? null;

  if (!type && !label) {
    res.status(400).json({ error: "Action type or label is required" });
    return;
  }

  const action = addAction(alert.id, {
    type: type || "custom",
    label,
    payload,
    createdBy: "human"
  });

  const updatedAlert = getAlert(alert.id);
  broadcastToAlert(alert.id, { type: "action", action, alert: updatedAlert });

  res.status(201).json(action);
});

wss.on("connection", (ws) => {
  wsClients.set(ws, { alertId: null });

  sendWs(ws, { type: "ready" });

  ws.on("message", async (data) => {
    let payload;
    try {
      payload = JSON.parse(data.toString());
    } catch (err) {
      sendWs(ws, { type: "error", message: "Invalid JSON payload" });
      return;
    }

    if (payload.type === "subscribe") {
      wsClients.set(ws, { alertId: payload.alertId || null });
      sendWs(ws, { type: "subscribed", alertId: payload.alertId || null });
      return;
    }

    if (payload.type === "chat") {
      const alertId = payload.alertId;
      const text = payload.text?.trim();
      if (!alertId || !text) {
        sendWs(ws, {
          type: "error",
          message: "alertId and text are required"
        });
        return;
      }

      const alert = getAlert(alertId);
      if (!alert) {
        sendWs(ws, { type: "error", message: "Alert not found" });
        return;
      }

      const humanMessage = addMessage(alert.id, {
        role: "human",
        text
      });
      broadcastToAlert(alert.id, { type: "message", message: humanMessage });

      const history = listMessages(alert.id);
      const agentReply = await agentOnHumanMessage({ alert, text, history });
      const agentMessage = addMessage(alert.id, {
        role: "agent",
        text: agentReply.text,
        meta: { suggestedActions: agentReply.suggestedActions }
      });
      broadcastToAlert(alert.id, { type: "message", message: agentMessage });
      return;
    }

    sendWs(ws, { type: "error", message: "Unknown message type" });
  });

  ws.on("close", () => {
    wsClients.delete(ws);
  });
});

server.listen(PORT, () => {
  console.log(`HITL agent server running on http://localhost:${PORT}`);
});
