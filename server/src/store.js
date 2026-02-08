import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";

const DATA_FILE =
  process.env.DATA_FILE ||
  path.join(process.cwd(), "data", "alerts.json");

const DEFAULT_DB = {
  alerts: [],
  messages: [],
  actions: []
};

let db = loadDb();

function loadDb() {
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    return { ...DEFAULT_DB };
  }
}

function persistDb() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeActions(actions) {
  if (!Array.isArray(actions)) {
    return [];
  }

  const prettifyLabel = (value) => {
    if (!value) return value;
    const text = String(value);
    return text.toLowerCase() === text
      ? text.charAt(0).toUpperCase() + text.slice(1)
      : text;
  };

  return actions.map((action) => {
    if (typeof action === "string") {
      const type = action.toLowerCase();
      return { type, label: prettifyLabel(action) };
    }
    if (!action || typeof action !== "object") {
      return { type: "custom", label: "Custom Action" };
    }
    const type = action.type || "custom";
    const label = prettifyLabel(action.label || action.type || "Custom Action");
    return { type, label };
  });
}

export function listAlerts({ status } = {}) {
  let alerts = db.alerts;
  if (status) {
    alerts = alerts.filter((alert) => alert.status === status);
  }
  return alerts
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export function getAlert(alertId) {
  return db.alerts.find((alert) => alert.id === alertId) || null;
}

export function listMessages(alertId) {
  return db.messages
    .filter((message) => message.alertId === alertId)
    .slice()
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

export function listActions(alertId) {
  return db.actions
    .filter((action) => action.alertId === alertId)
    .slice()
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

export function createAlert({ title, payload, availableActions }) {
  const createdAt = nowIso();
  const alert = {
    id: nanoid(10),
    title: title || "Incoming Alert",
    payload: payload ?? {},
    availableActions: normalizeActions(availableActions),
    status: "pending",
    createdAt,
    updatedAt: createdAt
  };
  db.alerts.push(alert);
  persistDb();
  return alert;
}

export function addMessage(alertId, { role, text, meta }) {
  const alert = getAlert(alertId);
  if (!alert) {
    return null;
  }
  const message = {
    id: nanoid(10),
    alertId,
    role,
    text,
    meta: meta ?? null,
    createdAt: nowIso()
  };
  db.messages.push(message);
  alert.updatedAt = nowIso();
  persistDb();
  return message;
}

export function addAction(
  alertId,
  { type, label, payload, createdBy, status }
) {
  const alert = getAlert(alertId);
  if (!alert) {
    return null;
  }

  const action = {
    id: nanoid(10),
    alertId,
    type: type || "custom",
    label: label || type || "Custom Action",
    payload: payload ?? null,
    createdBy: createdBy || "human",
    createdAt: nowIso()
  };

  db.actions.push(action);

  if (status) {
    alert.status = status;
  } else if (action.type === "approve") {
    alert.status = "approved";
  } else if (action.type === "modify") {
    alert.status = "modified";
  } else if (action.type === "reject") {
    alert.status = "rejected";
  } else {
    alert.status = "actioned";
  }

  alert.updatedAt = nowIso();
  persistDb();
  return action;
}

export function resetDb(nextDb = DEFAULT_DB) {
  db = nextDb;
  persistDb();
}
