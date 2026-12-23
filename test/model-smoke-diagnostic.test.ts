import assert from "node:assert/strict";
import test from "node:test";
import { modelSmokeFailureDiagnostic } from "../src/model-smoke-diagnostic.js";

test("model smoke diagnostic reports only the numeric status and omits fake secrets", () => {
  const error = Object.assign(new Error("fake-secret-in-message"), {
    status: 401,
    errorType: "fake-secret-in-error-type"
  });
  const diagnostic = modelSmokeFailureDiagnostic(error);

  assert.equal(diagnostic, "Model smoke failed (HTTP status: 401).");
  assert.equal(diagnostic.includes("fake-secret-in-message"), false);
  assert.equal(diagnostic.includes("fake-secret-in-error-type"), false);
  assert.equal(diagnostic.includes(error.message), false);
});

test("model smoke diagnostic omits invalid status and does not display errorType", () => {
  const error = Object.assign(new Error("fake-secret-in-message"), {
    status: "401",
    errorType: "fake-secret-in-error-type"
  });

  assert.equal(modelSmokeFailureDiagnostic(error), "Model smoke failed.");
});
