import assert from "node:assert/strict";
import test from "node:test";
import { createNightOwlProvider } from "../src/model.js";

test("provider uses explicitly configured API key and does not serialize it", () => {
  const provider = createNightOwlProvider({
    OMEGA_MODEL_API_KEY: "must-not-appear-in-logs",
    OMEGA_MODEL_BASE_URL: "https://api.example.test/v1",
    OMEGA_MODEL: "example-model"
  });
  assert.equal(provider.id, "nightowl");
  assert.equal(provider.requestModel, "example-model");
  assert.equal(JSON.stringify(provider).includes("must-not-appear-in-logs"), false);
});
