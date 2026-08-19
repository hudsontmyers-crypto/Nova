// Anthropic adapter (paid — included so Nova can also run on Claude, but the
// free providers above are what the default setup uses).
const ENDPOINT = "https://api.anthropic.com/v1/messages";

function toAnthropicMessages(messages) {
  const out = [];
  for (const message of messages) {
    if (message.role === "user") {
      out.push({ role: "user", content: [{ type: "text", text: message.content }] });
    } else if (message.role === "assistant") {
      const content = [];
      if (message.content) content.push({ type: "text", text: message.content });
      for (const call of message.toolCalls || []) {
        content.push({ type: "tool_use", id: call.id, name: call.name, input: call.args });
      }
      if (content.length) out.push({ role: "assistant", content });
    } else if (message.role === "tool") {
      // Tool results ride back on a user turn in Anthropic's format.
      out.push({
        role: "user",
        content: [{ type: "tool_result", tool_use_id: message.toolCallId, content: message.content }],
      });
    }
  }
  return out;
}

export async function chatAnthropic({ apiKey, model, system, messages, tools }) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      system,
      messages: toAnthropicMessages(messages),
      tools: (tools || []).map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      })),
    }),
  });

  if (!response.ok) {
    throw new Error(`Anthropic API error ${response.status}: ${await response.text()}`);
  }

  const data = await response.json();
  const blocks = data.content || [];
  const text = blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
  const toolCalls = blocks
    .filter((block) => block.type === "tool_use")
    .map((block) => ({ id: block.id, name: block.name, args: block.input || {} }));

  return { text, toolCalls };
}
