export interface ServerConfig {
  port: number;
  llmApiKey?: string;
  llmBaseUrl?: string;
  llmModel: string;
}

export function getServerConfig(): ServerConfig {
  const port = Number.parseInt(process.env.PORT ?? "5174", 10);

  return {
    port: Number.isFinite(port) ? port : 5174,
    llmApiKey: process.env.LLM_API_KEY ?? process.env.DEEPSEEK_API_KEY ?? process.env.OPENAI_API_KEY,
    llmBaseUrl: process.env.LLM_BASE_URL ?? process.env.OPENAI_BASE_URL ?? "https://api.deepseek.com",
    llmModel: process.env.LLM_MODEL ?? process.env.OPENAI_MODEL ?? "deepseek-v4-pro"
  };
}
