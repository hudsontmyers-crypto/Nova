// One adapter for every service that speaks the OpenAI /chat/completions shape:
// Ollama (local, free), Groq (free tier), OpenRouter, Together, OpenAI itself.
function toOpenAIMessages(system, messages) {
  const out = [{ role: "system", content: system }];
  for (const message of messages) {
    if (message.role === "user") {
      out.push({ role: "user", content: message.content });
    } else if (message.role === "assistant") {
      const entry = { role: "assistant", content: message.content || "" };
      if (message.toolCalls?.length) {
        entry.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        }));
      }
      out.push(entry);
    } else if (message.role === "tool") {
      out.push({ role: "tool", tool_call_id: message.toolCallId, content: message.content });
    }
  }
  return out;
}

function parseArguments(raw) {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    // Small local models occasionally emit not-quite-JSON arguments. Rather
    // than crashing the turn, hand the agent an empty object — the tool layer
    // validates its own inputs and will report what was missing.
    return {};
  }
}

export async function chatOpenAICompatible({ baseUrl, apiKey, model, system, messages, tools }) {
  const body = {
    model,
    messages: toOpenAIMessages(system, messages),
    temperature: 0.4,
  };
  if (tools?.length) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
    body.tool_choice = "auto";
  }

  let response;
  try {
    response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (baseUrl.includes("localhost") || baseUrl.includes("127.0.0.1")) {
      throw new Error(
        `Couldn't reach Ollama at ${baseUrl}. Install it from https://ollama.com, then run ` +
          `"ollama serve" and "ollama pull ${model}".`
      );
    }
    throw err;
  }

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Model API error ${response.status}: ${detail}`);
  }

  const data = await response.json();
  const message = data.choices?.[0]?.message || {};
  const toolCalls = (message.tool_calls || []).map((call, index) => ({
    id: call.id || `call_${Date.now()}_${index}`,
    name: call.function?.name,
    args: parseArguments(call.function?.arguments),
  }));

  return { text: (message.content || "").trim(), toolCalls };
}
