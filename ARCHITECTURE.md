# Human-in-the-Loop Agent Console Architecture

## Overview
This project is a lightweight alert triage console that accepts webhook alerts, drafts an action plan, and allows real-time chat with an agent assistant before a human approves the plan, requests changes, rejects it, or submits a custom action.

## Components
- **Node API server** (`/Users/pardhu/Documents/New project 2/server/src/index.js`): Webhook intake, alert CRUD, chat, action handling, Gemini integration, and WebSocket events.
- **In-memory + JSON store** (`/Users/pardhu/Documents/New project 2/server/src/store.js`): Persists alerts, messages, and actions to `server/data/alerts.json`.
- **Agent adapter** (`/Users/pardhu/Documents/New project 2/server/src/agent.js`): Uses Gemini when `GEMINI_API_KEY` is present, falls back to deterministic heuristics otherwise.
- **React client** (`/Users/pardhu/Documents/New project 2/client/src/App.jsx`): UI for alert list, payload viewer, chat, and action submission.

## Data Model
- **Alert**
  - `id`: string
  - `title`: string
  - `payload`: object
  - `availableActions`: array of `{ type, label }`
  - `status`: `pending | approved | modified | rejected | actioned`
  - `createdAt`, `updatedAt`: ISO timestamps
- **Message**
  - `id`, `alertId`
  - `role`: `human | agent`
  - `text`
  - `meta`: optional (e.g., `suggestedActions`)
  - `createdAt`: ISO timestamp
- **Action**
  - `id`, `alertId`
  - `type`, `label`
  - `payload`: optional
  - `createdBy`: `human`
  - `createdAt`: ISO timestamp

## Flow: Alert Intake
1. External system posts to `POST /api/webhook/alerts`.
2. The server normalizes `actions` to `{ type, label }` and creates an `Alert` with `status = pending`.
3. The agent generates an initial action plan (Gemini if configured, otherwise deterministic fallback) and stores it as a message, prefaced by an assistant intro.
4. The UI polls `/api/alerts` and `/api/alerts/:id` to display the new alert, plan, and suggested actions.

## Flow: Human + Agent Chat (WebSocket)
1. The UI opens `ws://<server>/ws` and sends `{ type: "subscribe", alertId }`.
2. The UI sends `{ type: "chat", alertId, text }` when a human submits a message.
3. The server stores the human message, calls the agent to produce an updated action plan, stores the reply, and broadcasts both messages to subscribers.
4. The UI updates the chat log in real time, with periodic HTTP polling as a fallback.

## Flow: Human Action
1. A human clicks **Approve plan**, **Request changes**, **Reject plan**, or submits a custom action to `POST /api/alerts/:id/actions`.
2. The server stores the action and updates the alert status.
3. The UI refreshes, showing the updated status and action log.

## Gemini Integration
- Enabled when `GEMINI_API_KEY` is set on the server process.
- Uses `GEMINI_MODEL` (default `gemini-2.5-flash`) and the Generative Language API.
- If Gemini fails or is blocked, the system falls back to deterministic guidance.

## API Surface
- `GET /api/health`
- `POST /api/webhook/alerts`
- `POST /api/dev/seed`
- `GET /api/alerts`
- `GET /api/alerts/:id`
- `POST /api/alerts/:id/messages`
- `POST /api/alerts/:id/actions`

## WebSocket Events
- Client → Server:
  - `subscribe`: `{ type: "subscribe", alertId }`
  - `chat`: `{ type: "chat", alertId, text }`
- Server → Client:
  - `ready`: `{ type: "ready" }`
  - `subscribed`: `{ type: "subscribed", alertId }`
  - `message`: `{ type: "message", message }`
  - `action`: `{ type: "action", action, alert }`
  - `alert`: `{ type: "alert", alert }`

## Verification Performed
- Ran the end-to-end test in `server/test/e2e.test.js`.
- Verified alert intake, chat, and approval action through the API.
