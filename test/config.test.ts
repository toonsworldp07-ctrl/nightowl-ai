import assert from "node:assert/strict";
import test from "node:test";
import { loadModelConfig } from "../src/config.js";

const localApiKey = "local-placeholder";
const model = "qwen2.5:3b";

function configFor(baseUrl: string) {
  return loadModelConfig({ OMEGA_MODEL_API_KEY: localApiKey, OMEGA_MODEL_BASE_URL: baseUrl, OMEGA_MODEL: model });
}

test("model config accepts HTTP localhost for a local Ollama endpoint", () => {
  const config = configFor("http://localhost:11434/v1");
  assert.equal(config.baseUrl, "http://localhost:11434/v1");
  assert.equal(config.model, model);
});

test("model config accepts HTTP IPv4 loopback", () => {
  assert.equal(configFor("http://127.0.0.1:11434/v1").baseUrl, "http://127.0.0.1:11434/v1");
});

test("model config accepts HTTP IPv6 loopback", () => {
  assert.equal(configFor("http://[::1]:11434/v1").baseUrl, "http://[::1]:11434/v1");
});

test("model config rejects HTTP for non-loopback hosts", () => {
  assert.throws(() => configFor("http://example.test/v1"), /must use HTTPS unless it is an HTTP loopback URL/);
});

test("model config continues to accept HTTPS endpoints", () => {
  assert.equal(configFor("https://api.example.test/v1/").baseUrl, "https://api.example.test/v1");
});

test("model config rejects credentials embedded in HTTPS or loopback HTTP URLs", () => {
  assert.throws(() => configFor("https://user:pass@example.test/v1"), /embedded credentials/);
  assert.throws(() => configFor("http://user:pass@localhost:11434/v1"), /embedded credentials/);
});

test("model config continues to require all model settings", () => {
  assert.throws(() => loadModelConfig({}), /OMEGA_MODEL_API_KEY is required/);
});
