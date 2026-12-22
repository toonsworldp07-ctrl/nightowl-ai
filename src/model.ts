import { ChatCompletionsCompatibleProvider } from "@future-agi/omega-core";
import { loadModelConfig, type Environment } from "./config.js";

export function createNightOwlProvider(environment?: Environment): ChatCompletionsCompatibleProvider {
  const config = loadModelConfig(environment);
  return new ChatCompletionsCompatibleProvider({
    id: "nightowl",
    model: config.model,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    timeoutMs: 60_000,
    streamOptions: null
  });
}
