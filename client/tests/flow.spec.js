import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const ROOT = path.resolve(process.cwd(), "..");
const SERVER_DIR = path.join(ROOT, "server");
const CLIENT_DIR = path.join(ROOT, "client");

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getOpenPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitForHealthy(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch (err) {
      // ignore
    }
    await wait(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function spawnProcess(cmd, args, options = {}) {
  const child = spawn(cmd, args, {
    stdio: ["ignore", "pipe", "pipe"],
    ...options
  });

  const logs = [];
  const pushLog = (chunk) => {
    const text = chunk.toString();
    logs.push(text);
    if (logs.length > 200) logs.shift();
  };

  child.stdout.on("data", pushLog);
  child.stderr.on("data", pushLog);

  return { child, logs };
}

let serverProcess;
let clientProcess;
let clientUrl;

const describeSerial = test.describe.serial;

describeSerial("Human-in-the-loop flow", () => {
  test.beforeAll(async () => {
    const serverPort = await getOpenPort();
    const clientPort = await getOpenPort();

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hitl-ui-"));
    const dataFile = path.join(dataDir, "alerts.json");
    const serverEnv = {
      ...process.env,
      PORT: String(serverPort),
      DATA_FILE: dataFile
    };

    const serverArgs = ["--env-file=.env", "src/index.js"];
    const serverSpawn = spawnProcess(process.execPath, serverArgs, {
      cwd: SERVER_DIR,
      env: serverEnv
    });
    serverProcess = serverSpawn;

    await waitForHealthy(`http://localhost:${serverPort}/api/health`, 20000);

    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
    const clientArgs = [
      "run",
      "dev",
      "--",
      "--port",
      String(clientPort),
      "--strictPort"
    ];
    const clientSpawn = spawnProcess(npmCmd, clientArgs, {
      cwd: CLIENT_DIR,
      env: {
        ...process.env,
        VITE_API_BASE: `http://localhost:${serverPort}`
      }
    });
    clientProcess = clientSpawn;

    clientUrl = `http://localhost:${clientPort}`;
    await waitForHealthy(clientUrl, 20000);
  });

  test.afterAll(async () => {
    if (clientProcess?.child && !clientProcess.child.killed) {
      clientProcess.child.kill("SIGTERM");
    }
    if (serverProcess?.child && !serverProcess.child.killed) {
      serverProcess.child.kill("SIGTERM");
    }
    await wait(500);
  });

  test("webhook -> chat -> approve", async ({ page }) => {
    await page.goto(clientUrl, { waitUntil: "networkidle" });

    await page.getByRole("button", { name: "Create demo alert" }).click();

    const alertItem = page
      .locator(".alert-list")
      .getByRole("button", { name: /Spike in checkout failures/i });
    await expect(alertItem).toBeVisible({ timeout: 15000 });
    await alertItem.click();

    await expect(
      page.getByRole("heading", { name: /Spike in checkout failures/i })
    ).toBeVisible();

    const chatInput = page.getByPlaceholder(
      "Ask the agent or give instructions..."
    );
    const agentBubbles = page.locator(".chat-log .bubble.agent");
    const initialAgentCount = await agentBubbles.count();

    await chatInput.fill("Can we approve this?");
    await page.getByRole("button", { name: "Send" }).click();

    await expect(agentBubbles).toHaveCount(initialAgentCount + 1, {
      timeout: 20000
    });
    const latestAgent = agentBubbles.last();
    await expect(latestAgent).toContainText(/Action plan:/i, { timeout: 10000 });

    await page.getByRole("button", { name: "Approve plan" }).click();

    const statusBadge = page.locator(".detail-head .status");
    await expect(statusBadge).toHaveText("Approved", { timeout: 15000 });
  });
});
