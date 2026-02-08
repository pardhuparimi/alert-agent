# Human-in-the-Loop Agent Console

A minimal React + Node project for alert intake, human approval/modification/rejection, and chat with an agent assistant.

## Features
- Webhook ingestion for alerts
- Review queue with status updates
- Agent-generated action plan with human approval/rejection
- Human actions (approve plan, request changes, reject plan, or custom)
- Agent chat per alert (WebSocket-driven)
- Persistent storage on disk (JSON file)

## Architecture
See `ARCHITECTURE.md` for the system overview and end-to-end flow.

## WebSocket
The client uses WebSockets for real-time chat updates.
- Server endpoint: `ws://localhost:3001/ws`
- Messages sent by client:
  - `{ "type": "subscribe", "alertId": "<id>" }`
  - `{ "type": "chat", "alertId": "<id>", "text": "..." }`
- Messages sent by server:
  - `{ "type": "message", "message": { ... } }`
  - `{ "type": "action", "action": { ... }, "alert": { ... } }`
  - `{ "type": "alert", "alert": { ... } }`

## Quick start

### Server
```bash
cd server
npm install
npm run dev
```

Optional Gemini integration:
```bash
cd server
# fill server/.env first, then:
npm run dev
```

### Client
```bash
cd client
npm install
npm run dev
```

The UI is served at `http://localhost:5173`.

## End-to-end test
```bash
cd server
npm install
npm test
```

## UI automation (Playwright)
```bash
cd client
npm install
npx playwright install
npm run test:e2e
```

## Webhook
Send alerts to:
```
POST http://localhost:3001/api/webhook/alerts
```

Example payload:
```json
{
  "title": "Payment failure spike",
  "severity": "high",
  "message": "Checkout failures jumped by 30%",
  "actions": [
    { "type": "approve", "label": "Approve" },
    { "type": "modify", "label": "Request changes" },
    { "type": "reject", "label": "Reject" }
  ]
}
```

## Data
The server stores data in `server/data/alerts.json` by default.
