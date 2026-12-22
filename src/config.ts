export interface NightOwlModelConfig {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
}

export type Environment = Readonly<Record<string, string | undefined>>;

export function loadModelConfig(environment: Environment = process.env): NightOwlModelConfig {
  const apiKey = required(environment, "OMEGA_MODEL_API_KEY");
  const baseUrl = required(environment, "OMEGA_MODEL_BASE_URL");
  const model = required(environment, "OMEGA_MODEL");

  let parsedBaseUrl: URL;
  try {
    parsedBaseUrl = new URL(baseUrl);
  } catch {
    throw new Error("OMEGA_MODEL_BASE_URL must be a valid HTTPS URL.");
  }
  if (parsedBaseUrl.protocol !== "https:") {
    throw new Error("OMEGA_MODEL_BASE_URL must use HTTPS.");
  }
  if (parsedBaseUrl.username || parsedBaseUrl.password) {
    throw new Error("OMEGA_MODEL_BASE_URL must not contain embedded credentials.");
  }

  return { apiKey, baseUrl: baseUrl.replace(/\/+$/, ""), model };
}

function required(environment: Environment, name: string): string {
  const value = environment[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required. Set it in the process environment; credentials are not read from project files.`);
  }
  return value;
}
