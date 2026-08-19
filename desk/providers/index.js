import { chatGemini } from "./gemini.js";
import { chatOpenAICompatible } from "./openaiCompatible.js";
import { chatAnthropic } from "./anthropic.js";

// Every provider below is reachable on a free plan:
//   ollama  — runs on your own machine, no account, no key, no limits
//   gemini  — Google AI Studio free tier, key from https://aistudio.google.com/apikey
//   groq    — Groq free tier, key from https://console.groq.com/keys
//   anthropic / openai-compatible — paid, supported for completeness
const PROVIDERS = {
  ollama: {
    label: "Ollama (local, free)",
    defaultModel: "llama3.1:8b",
    needsKey: false,
    call: (opts) =>
      chatOpenAICompatible({
        ...opts,
        baseUrl: process.env.OLLAMA_URL || "http://localhost:11434/v1",
        apiKey: "ollama",
      }),
  },
  gemini: {
    label: "Google Gemini (free tier)",
    defaultModel: "gemini-2.5-flash",
    keyEnv: "GEMINI_API_KEY",
    needsKey: true,
    call: (opts) => chatGemini({ ...opts, apiKey: process.env.GEMINI_API_KEY }),
  },
  groq: {
    label: "Groq (free tier)",
    defaultModel: "llama-3.3-70b-versatile",
    keyEnv: "GROQ_API_KEY",
    needsKey: true,
    call: (opts) =>
      chatOpenAICompatible({
        ...opts,
        baseUrl: "https://api.groq.com/openai/v1",
        apiKey: process.env.GROQ_API_KEY,
      }),
  },
  anthropic: {
    label: "Anthropic (paid)",
    defaultModel: "claude-sonnet-5",
    keyEnv: "ANTHROPIC_API_KEY",
    needsKey: true,
    call: (opts) => chatAnthropic({ ...opts, apiKey: process.env.ANTHROPIC_API_KEY }),
  },
  openai: {
    label: "OpenAI-compatible endpoint (paid)",
    defaultModel: "gpt-4o-mini",
    keyEnv: "OPENAI_API_KEY",
    needsKey: true,
    call: (opts) =>
      chatOpenAICompatible({
        ...opts,
        baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
        apiKey: process.env.OPENAI_API_KEY,
      }),
  },
};

export function listProviders() {
  return Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, defaultModel: p.defaultModel }));
}

// Picks the provider from NOVA_PROVIDER, or — if that's unset — the first one
// whose API key happens to be present, so a fresh install with just one key in
// .env works without any extra configuration.
export function resolveProvider() {
  const explicit = (process.env.NOVA_PROVIDER || "").trim().toLowerCase();
  if (explicit) {
    const provider = PROVIDERS[explicit];
    if (!provider) {
      throw new Error(
        `Unknown NOVA_PROVIDER "${explicit}". Valid values: ${Object.keys(PROVIDERS).join(", ")}`
      );
    }
    return { id: explicit, ...provider };
  }
  for (const id of ["gemini", "groq", "anthropic", "openai"]) {
    if (process.env[PROVIDERS[id].keyEnv]) return { id, ...PROVIDERS[id] };
  }
  return { id: "ollama", ...PROVIDERS.ollama };
}

export function providerStatus() {
  const provider = resolveProvider();
  const model = process.env.NOVA_MODEL || provider.defaultModel;
  const ready = !provider.needsKey || Boolean(process.env[provider.keyEnv]);
  return {
    id: provider.id,
    label: provider.label,
    model,
    ready,
    hint: ready
      ? null
      : `Set ${provider.keyEnv} in your .env file (or switch NOVA_PROVIDER to ollama to run fully offline).`,
  };
}

// Ollama needs no key, so "configured" doesn't mean "working" — the app is
// only really ready once the local server actually answers. Checked here so the
// status bar can say so before the first message fails.
export async function probeProvider() {
  const status = providerStatus();
  if (status.id !== "ollama" || !status.ready) return status;

  const base = (process.env.OLLAMA_URL || "http://localhost:11434/v1").replace(/\/$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(`${base}/models`, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return status;
  } catch {
    return {
      ...status,
      ready: false,
      hint: `Ollama isn't running at ${base}. Install it from https://ollama.com, then run "ollama pull ${status.model}".`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Single entry point the agent talks to.
 * @param {{ system: string, messages: object[], tools: object[] }} opts
 * @returns {Promise<{ text: string, toolCalls: {id: string, name: string, args: object}[] }>}
 */
export async function chat(opts) {
  const provider = resolveProvider();
  if (provider.needsKey && !process.env[provider.keyEnv]) {
    throw new Error(
      `${provider.label} needs ${provider.keyEnv} set in your .env file. ` +
        `Or set NOVA_PROVIDER=ollama to run a free model on this computer instead.`
    );
  }
  return provider.call({ ...opts, model: process.env.NOVA_MODEL || provider.defaultModel });
}
