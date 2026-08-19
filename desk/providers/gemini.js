// Google Gemini adapter. Uses plain fetch (Node 18+) so there's no extra SDK
// to install. Free API keys come from https://aistudio.google.com/apikey.
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

// Gemini speaks "user"/"model" and carries tool results as a functionResponse
// part on a user turn, so the neutral message list gets translated here.
function toGeminiContents(messages) {
  const contents = [];
  for (const message of messages) {
    if (message.role === "user") {
      contents.push({ role: "user", parts: [{ text: message.content }] });
    } else if (message.role === "assistant") {
      const parts = [];
      if (message.content) parts.push({ text: message.content });
      for (const call of message.toolCalls || []) {
        parts.push({ functionCall: { name: call.name, args: call.args } });
      }
      if (parts.length) contents.push({ role: "model", parts });
    } else if (message.role === "tool") {
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: message.name,
              response: { result: message.content },
            },
          },
        ],
      });
    }
  }
  return contents;
}

export async function chatGemini({ apiKey, model, system, messages, tools }) {
  const body = {
    system_instruction: { parts: [{ text: system }] },
    contents: toGeminiContents(messages),
    generationConfig: { temperature: 0.4, maxOutputTokens: 2048 },
  };
  if (tools?.length) {
    body.tools = [
      {
        function_declarations: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
      },
    ];
  }

  const response = await fetch(`${ENDPOINT}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text();
    if (response.status === 404) {
      throw new Error(
        `Gemini doesn't recognize the model "${model}". Set NOVA_MODEL in .env to a model listed ` +
          `at https://aistudio.google.com (e.g. gemini-2.5-flash or gemini-2.0-flash). Details: ${detail}`
      );
    }
    if (response.status === 429) {
      throw new Error("Gemini free-tier rate limit hit. Wait a minute and try again.");
    }
    throw new Error(`Gemini API error ${response.status}: ${detail}`);
  }

  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts
    .filter((part) => typeof part.text === "string")
    .map((part) => part.text)
    .join("")
    .trim();
  const toolCalls = parts
    .filter((part) => part.functionCall)
    // Gemini doesn't hand back call IDs, so make stable local ones for pairing.
    .map((part, index) => ({
      id: `gemini_${Date.now()}_${index}`,
      name: part.functionCall.name,
      args: part.functionCall.args || {},
    }));

  return { text, toolCalls };
}
