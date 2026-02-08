import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE_TIMEOUT_MS = 15000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(url, timeoutMs = BASE_TIMEOUT_MS) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return;
      }
    } catch (err) {
      // ignore until timeout
    }
    await sleep(250);
  }
  throw new Error("Server did not become healthy in time");
}

async function startServer({ port, dataFile }) {
  const cwd = process.cwd();
  const env = {
    ...process.env,
    PORT: String(port),
    DATA_FILE: dataFile
  };

  const child = spawn(process.execPath, ["src/index.js"], {
    cwd,
    env,
    stdio: "ignore"
  });

  const baseUrl = `http://localhost:${port}`;
  await waitForHealth(`${baseUrl}/api/health`);
  return { child, baseUrl };
}

async function stopServer(child) {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
  await sleep(300);
}

test("end-to-end alert approval flow", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hitl-agent-"));
  const dataFile = path.join(tmpDir, "alerts.json");
  const port = 3100 + Math.floor(Math.random() * 2000);

  const { child, baseUrl } = await startServer({ port, dataFile });

  try {
    const webhookPayload = {
      title: "Payment failure spike",
      severity: "high",
      message: "Checkout failures jumped by 30%",
      actions: ["approve", "modify", "reject"]
    };

    const webhookRes = await fetch(`${baseUrl}/api/webhook/alerts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookPayload)
    });
    assert.equal(webhookRes.status, 201);
    const webhookBody = await webhookRes.json();
    assert.ok(webhookBody.id);

    const listRes = await fetch(`${baseUrl}/api/alerts`);
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.ok(list.length >= 1);
    const alert = list.find((item) => item.id === webhookBody.id);
    assert.ok(alert);
    assert.equal(alert.status, "pending");
    assert.deepEqual(alert.availableActions, [
      { type: "approve", label: "Approve" },
      { type: "modify", label: "Modify" },
      { type: "reject", label: "Reject" }
    ]);

    const detailRes = await fetch(`${baseUrl}/api/alerts/${alert.id}`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.alert.id, alert.id);
    assert.ok(detail.messages.length >= 1);
    assert.equal(detail.messages[0].role, "agent");

    const chatRes = await fetch(`${baseUrl}/api/alerts/${alert.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Should we approve this?" })
    });
    assert.equal(chatRes.status, 201);
    const chatBody = await chatRes.json();
    assert.equal(chatBody.human.role, "human");
    assert.equal(chatBody.agent.role, "agent");

    const actionRes = await fetch(`${baseUrl}/api/alerts/${alert.id}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "approve", label: "Approve" })
    });
    assert.equal(actionRes.status, 201);
    const actionBody = await actionRes.json();
    assert.equal(actionBody.type, "approve");

    const finalDetailRes = await fetch(`${baseUrl}/api/alerts/${alert.id}`);
    assert.equal(finalDetailRes.status, 200);
    const finalDetail = await finalDetailRes.json();
    assert.equal(finalDetail.alert.status, "approved");
    assert.ok(finalDetail.actions.length >= 1);
  } finally {
    await stopServer(child);
  }
}, { timeout: BASE_TIMEOUT_MS });
