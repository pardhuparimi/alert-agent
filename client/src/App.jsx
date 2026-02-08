import React, { useEffect, useMemo, useRef, useState } from "react";

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:3001";
const WS_URL = (() => {
  const url = new URL(API_BASE);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  return url.toString();
})();

const statusLabels = {
  pending: "Pending",
  approved: "Approved",
  modified: "Modified",
  rejected: "Rejected",
  actioned: "Actioned"
};

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

async function apiFetch(path, options) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  if (!res.ok) {
    const message = await res.text();
    throw new Error(message || "Request failed");
  }
  return res.json();
}

export default function App() {
  const [alerts, setAlerts] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [messageText, setMessageText] = useState("");
  const [actionLabel, setActionLabel] = useState("");
  const [actionNote, setActionNote] = useState("");
  const [error, setError] = useState("");
  const wsRef = useRef(null);
  const [wsReady, setWsReady] = useState(false);

  const selectedAlert = useMemo(() => {
    return detail?.alert || alerts.find((alert) => alert.id === selectedId) || null;
  }, [alerts, detail, selectedId]);

  const fetchAlerts = async () => {
    try {
      const data = await apiFetch("/api/alerts");
      setAlerts(data);
      if (!selectedId && data.length > 0) {
        setSelectedId(data[0].id);
      }
    } catch (err) {
      setError(err.message);
    }
  };

  const fetchDetail = async (alertId) => {
    if (!alertId) return;
    setLoadingDetail(true);
    try {
      const data = await apiFetch(`/api/alerts/${alertId}`);
      setDetail(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    fetchAlerts();
    const interval = setInterval(fetchAlerts, 4000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsReady(true);
      if (selectedId) {
        ws.send(JSON.stringify({ type: "subscribe", alertId: selectedId }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === "message") {
          const message = payload.message;
          setDetail((prev) => {
            if (!prev || prev.alert?.id !== message.alertId) return prev;
            if (prev.messages.some((item) => item.id === message.id)) return prev;
            return { ...prev, messages: [...prev.messages, message] };
          });
          return;
        }

        if (payload.type === "action") {
          const action = payload.action;
          const updatedAlert = payload.alert;
          setDetail((prev) => {
            if (!prev || prev.alert?.id !== action.alertId) return prev;
            if (prev.actions.some((item) => item.id === action.id)) return prev;
            return {
              ...prev,
              alert: updatedAlert || prev.alert,
              actions: [...prev.actions, action]
            };
          });
          if (updatedAlert) {
            setAlerts((prev) =>
              prev.map((item) =>
                item.id === updatedAlert.id ? updatedAlert : item
              )
            );
          }
          return;
        }

        if (payload.type === "alert") {
          const alert = payload.alert;
          if (!alert?.id) return;
          setAlerts((prev) => {
            if (prev.some((item) => item.id === alert.id)) return prev;
            return [alert, ...prev];
          });
          return;
        }

        if (payload.type === "error") {
          setError(payload.message || "WebSocket error");
        }
      } catch (err) {
        setError("WebSocket message parse error");
      }
    };

    ws.onclose = () => {
      setWsReady(false);
    };

    ws.onerror = () => {
      setWsReady(false);
    };

    return () => {
      ws.close();
    };
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    fetchDetail(selectedId);
    const interval = setInterval(() => fetchDetail(selectedId), 8000);
    return () => clearInterval(interval);
  }, [selectedId]);

  const handleSendMessage = async () => {
    if (!messageText.trim() || !selectedAlert) return;
    const text = messageText.trim();
    setMessageText("");
    if (wsReady && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: "chat", alertId: selectedAlert.id, text })
      );
      return;
    }
    setError("WebSocket is not connected. Unable to send chat message.");
  };

  const handleAction = async (action) => {
    if (!selectedAlert) return;
    try {
      await apiFetch(`/api/alerts/${selectedAlert.id}/actions`, {
        method: "POST",
        body: JSON.stringify(action)
      });
      fetchDetail(selectedAlert.id);
      fetchAlerts();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCustomAction = async () => {
    if (!actionLabel.trim() || !selectedAlert) return;
    await handleAction({
      type: "custom",
      label: actionLabel.trim(),
      payload: actionNote.trim() ? { note: actionNote.trim() } : null
    });
    setActionLabel("");
    setActionNote("");
  };

  const handleSeed = async () => {
    try {
      await apiFetch("/api/dev/seed", { method: "POST" });
      fetchAlerts();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <p className="eyebrow">Human-in-the-loop agent console</p>
          <h1>Alert Review & Approval</h1>
          <p className="subtle">
            Webhook: <span>{API_BASE}/api/webhook/alerts</span>
          </p>
        </div>
        <button className="ghost" onClick={handleSeed}>
          Create demo alert
        </button>
      </header>

      {error ? <div className="error">{error}</div> : null}

      <main className="grid">
        <section className="panel list">
          <div className="panel-head">
            <h2>Alerts</h2>
            <span className="count">{alerts.length}</span>
          </div>
          <div className="alert-list">
            {alerts.length === 0 ? (
              <div className="empty">No alerts yet.</div>
            ) : (
              alerts.map((alert) => (
                <button
                  key={alert.id}
                  className={`alert-item ${
                    selectedId === alert.id ? "active" : ""
                  }`}
                  onClick={() => setSelectedId(alert.id)}
                >
                  <div>
                    <p className="title">{alert.title}</p>
                    <p className="meta">
                      {formatTime(alert.createdAt)} · {alert.id}
                    </p>
                  </div>
                  <span className={`status ${alert.status}`}>
                    {statusLabels[alert.status] || alert.status}
                  </span>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="panel detail">
          {!selectedAlert ? (
            <div className="empty">Select an alert to review.</div>
          ) : (
            <div className="detail-wrap">
              <div className="detail-head">
                <div>
                  <p className="eyebrow">Alert</p>
                  <h2>{selectedAlert.title}</h2>
                  <p className="meta">
                    {formatTime(selectedAlert.createdAt)} · {selectedAlert.id}
                  </p>
                </div>
                <span className={`status ${selectedAlert.status}`}>
                  {statusLabels[selectedAlert.status] || selectedAlert.status}
                </span>
              </div>

              <div className="detail-grid">
                <section className="card">
                  <h3>Payload</h3>
                  <pre>
                    {JSON.stringify(selectedAlert.payload || {}, null, 2)}
                  </pre>
                </section>

                <section className="card">
                  <h3>Actions</h3>
                  <div className="actions">
                    {(selectedAlert.availableActions || []).map((action) => (
                      <button
                        key={`${action.type}-${action.label}`}
                        className="action"
                        onClick={() => handleAction(action)}
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                  <div className="custom-action">
                    <input
                      value={actionLabel}
                      onChange={(event) => setActionLabel(event.target.value)}
                      placeholder="Custom action label"
                    />
                    <input
                      value={actionNote}
                      onChange={(event) => setActionNote(event.target.value)}
                      placeholder="Optional note"
                    />
                    <button onClick={handleCustomAction}>Submit</button>
                  </div>
                </section>

                <section className="card chat">
                  <h3>Chat</h3>
                  <div className="chat-log">
                    {(detail?.messages || []).map((message) => (
                      <div
                        key={message.id}
                        className={`bubble ${message.role}`}
                      >
                        <p className="role">{message.role}</p>
                        <p>{message.text}</p>
                        <span className="time">{formatTime(message.createdAt)}</span>
                      </div>
                    ))}
                    {loadingDetail && detail?.messages?.length === 0 ? (
                      <div className="empty">Loading conversation...</div>
                    ) : null}
                  </div>
                  <div className="chat-input">
                    <input
                      value={messageText}
                      onChange={(event) => setMessageText(event.target.value)}
                      placeholder="Ask the agent or give instructions..."
                      onKeyDown={(event) => {
                        if (event.key === "Enter") handleSendMessage();
                      }}
                    />
                    <button onClick={handleSendMessage}>Send</button>
                  </div>
                </section>

                <section className="card">
                  <h3>Action Log</h3>
                  <div className="action-log">
                    {(detail?.actions || []).length === 0 ? (
                      <p className="empty">No actions yet.</p>
                    ) : (
                      detail.actions.map((action) => (
                        <div key={action.id} className="action-item">
                          <div>
                            <p className="title">{action.label}</p>
                            <p className="meta">
                              {action.type} · {formatTime(action.createdAt)}
                            </p>
                          </div>
                          <span className="badge">{action.createdBy}</span>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
