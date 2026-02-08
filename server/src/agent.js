const DEFAULT_ACTIONS = [
  { type: "approve", label: "Approve plan" },
  { type: "modify", label: "Request changes" },
  { type: "reject", label: "Reject plan" }
];

const INTRO_TEXT =
  "I am an assistant designed to help you triage this alert. " +
  "My role is to provide context, answer your questions, and guide you through the action plan.";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

function normalizeActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0) {
    return DEFAULT_ACTIONS;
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
    return {
      type: action.type || "custom",
      label: prettifyLabel(action.label || action.type || "Custom Action")
    };
  });
}

function formatAlertContext(alert) {
  return [
    "Alert context:",
    `Title: ${alert.title}`,
    `Status: ${alert.status}`,
    `Available actions: ${(alert.availableActions || [])
      .map((action) => action.label || action.type)
      .join(", ") || "None"}`,
    "Payload:",
    JSON.stringify(alert.payload || {}, null, 2)
  ].join("\n");
}

function mapHistoryToContents(history = []) {
  return history
    .filter((message) => message?.text)
    .map((message) => ({
      role: message.role === "human" ? "user" : "model",
      parts: [{ text: message.text }]
    }));
}

async function callGemini({ alert, history, systemText, userText }) {
  if (!GEMINI_API_KEY) {
    return null;
  }

  const systemInstruction = {
    parts: [
      {
        text:
          systemText ||
          "You are a human-in-the-loop alert triage assistant. " +
            "Provide concise guidance (2-4 sentences) and end by asking the human to choose an action. " +
            "If helpful, suggest which action fits best."
      }
    ]
  };

  const contents = [
    { role: "user", parts: [{ text: formatAlertContext(alert) }] },
    ...mapHistoryToContents(history)
  ];

  if (userText) {
    contents.push({
      role: "user",
      parts: [{ text: userText }]
    });
  }

  const res = await fetch(GEMINI_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": GEMINI_API_KEY
    },
    body: JSON.stringify({
      systemInstruction,
      contents,
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 220
      }
    })
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(
      `Gemini request failed (${res.status}): ${errorText || "unknown error"}`
    );
  }

  const data = await res.json();
  const blocked =
    data?.promptFeedback?.blockReason ||
    data?.candidates?.[0]?.finishReason === "SAFETY";
  if (blocked) {
    return "I can't respond to that request due to safety constraints. Please choose an action directly.";
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((part) => part.text).filter(Boolean).join("").trim();
  return text || null;
}

function ensureBulletedPlan(text) {
  if (!text) return "";
  const trimmed = text.trim();
  if (trimmed.startsWith("- ") || trimmed.startsWith("1.")) {
    return trimmed;
  }
  return trimmed
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `- ${line}`)
    .join("\n");
}

function buildFallbackPlan(alert) {
  const payload = alert.payload || {};
  const service = payload.service || payload.component || "the affected system";
  const severity = payload.severity || "unknown";

  return [
    `Validate impact for ${service} (severity: ${severity}) using recent metrics and logs.`,
    "Check recent deployments, config changes, or incident history for likely causes.",
    "Decide the mitigation (rollback, throttle, or escalate) and assign an owner."
  ]
    .map((line) => `- ${line}`)
    .join("\n");
}

async function generatePlan({ alert, history }) {
  const planText = await callGemini({
    alert,
    history,
    systemText:
      "You are a human-in-the-loop alert triage assistant. " +
      "Return only a concise action plan as 3-5 bullet points. " +
      "Do not include a preamble or conclusion.",
    userText:
      "Generate the action plan for this alert that a human can approve or reject."
  });

  if (!planText) {
    return buildFallbackPlan(alert);
  }

  return ensureBulletedPlan(planText);
}

function formatPlanResponse(plan, { updated = false } = {}) {
  const heading = updated ? "Updated action plan:" : "Action plan:";
  return `${INTRO_TEXT}\n\n${heading}\n${plan}\n\nPlease approve the plan, request changes, or reject it.`;
}

function suggestFromText(text) {
  const lowered = text.toLowerCase();
  if (lowered.includes("approve") || lowered.includes("ship")) {
    return "It sounds like approval. If that's right, click Approve plan.";
  }
  if (lowered.includes("reject") || lowered.includes("deny")) {
    return "Sounds like rejection. If that's right, click Reject plan.";
  }
  if (lowered.includes("change") || lowered.includes("modify")) {
    return "Sounds like a modification request. If that's right, click Request changes.";
  }
  return "If you want me to take an action, pick one of the actions or enter a custom one.";
}

export async function agentOnNewAlert(alert, history = []) {
  const actions = normalizeActions(alert.availableActions);
  try {
    const plan = await generatePlan({ alert, history });
    return { text: formatPlanResponse(plan), suggestedActions: actions };
  } catch (err) {
    console.error(err);
  }

  return {
    text: formatPlanResponse(buildFallbackPlan(alert)),
    suggestedActions: actions
  };
}

export async function agentOnHumanMessage({ alert, text, history = [] }) {
  const actions = normalizeActions(alert.availableActions);
  try {
    const plan = await generatePlan({ alert, history });
    return {
      text: formatPlanResponse(plan, { updated: true }),
      suggestedActions: actions
    };
  } catch (err) {
    console.error(err);
  }

  return {
    text: formatPlanResponse(buildFallbackPlan(alert), { updated: true }),
    suggestedActions: actions
  };
}

export function defaultActions() {
  return DEFAULT_ACTIONS;
}
