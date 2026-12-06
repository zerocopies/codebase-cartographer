export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  chatModel: string;
  embedModel: string;
}

export function loadLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  const apiKey = env.CARTO_API_KEY ?? "";
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (env.CARTO_API_BASE ?? "https://api.mistral.ai/v1").replace(/\/$/, ""),
    chatModel: env.CARTO_MODEL ?? "mistral-small-latest",
    embedModel: env.CARTO_EMBED_MODEL ?? "mistral-embed",
  };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export async function embedTexts(
  config: LlmConfig,
  texts: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<number[][]> {
  const response = await fetchImpl(`${config.baseUrl}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({ model: config.embedModel, input: texts }),
  });
  if (!response.ok) {
    throw new Error(`embedding request failed: ${response.status} ${await response.text()}`);
  }
  const data = (await response.json()) as { data: { embedding: number[] }[] };
  return data.data.map((d) => d.embedding);
}

export async function chat(
  config: LlmConfig,
  messages: ChatMessage[],
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.chatModel,
      messages,
      temperature: 0.2,
    }),
  });
  if (!response.ok) {
    throw new Error(`chat request failed: ${response.status} ${await response.text()}`);
  }
  const data = (await response.json()) as { choices: { message: { content: string } }[] };
  return data.choices[0]?.message?.content ?? "";
}
