import assert from "node:assert/strict";
import test from "node:test";
import { loadModelConfig } from "../src/config.js";

test("model config requires an API key, HTTPS endpoint, and model", () => {
  assert.throws(() => loadModelConfig({}), /OMEGA_MODEL_API_KEY is required/);
  assert.throws(() => loadModelConfig({ OMEGA_MODEL_API_KEY: "secret", OMEGA_MODEL_BASE_URL: "http://example.test", OMEGA_MODEL: "x" }), /HTTPS/);
  const config = loadModelConfig({ OMEGA_MODEL_API_KEY: "secret", OMEGA_MODEL_BASE_URL: "https://api.example.test/v1/", OMEGA_MODEL: "model-name" });
  assert.equal(config.baseUrl, "https://api.example.test/v1");
  assert.equal(config.model, "model-name");
  assert.equal(config.apiKey, "secret");
});

test("model config rejects credentials embedded in base URL", () => {
  assert.throws(() => loadModelConfig({ OMEGA_MODEL_API_KEY: "secret", OMEGA_MODEL_BASE_URL: "https://user:pass@example.test/v1", OMEGA_MODEL: "x" }), /embedded credentials/);
});
