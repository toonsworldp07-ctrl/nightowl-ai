import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentSpec, ModelRequest, ModelResponse, ModelProvider } from "@future-agi/omega-core";
import {
  analyzeContextWithProvider,
  prepareModelContext,
  requestModelContentConsent,
  runConsentGatedModelAnalysis,
  type ModelContext
} from "../src/maintenance/model-analysis.js";
import type { GitRead } from "../src/repository/scan.js";

const apiKey = "model-analysis-test-api-key-sentinel";
const context: ModelContext = {
  repositoryPath: "C:/repo",
  head: "a".repeat(40),
  files: [{ path: "src/main.ts", content: `const marker = "${apiKey}";` }],
  payloadBytes: 128
};

function mockGit(files: readonly string[]): GitRead {
  return (_root, args) => {
    if (args[0] === "rev-parse") return `${"a".repeat(40)}\n`;
    if (args[0] === "status") return "";
    if (args[0] === "ls-files") return `${files.join("\n")}\n`;
    throw new Error("unexpected Git command");
  };
}

test("model context is bounded and excludes sensitive files and exact API-key values", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-model-context-"));
  try {
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, ".omega"), { recursive: true });
    await writeFile(path.join(root, "src", "main.ts"), `export const marker = "${apiKey}";\n`);
    await writeFile(path.join(root, ".env"), `OMEGA_MODEL_API_KEY=${apiKey}\n`);
    await writeFile(path.join(root, ".omega", "local-secret.ts"), `export const key = "${apiKey}";\n`);
    const context = await prepareModelContext(root, mockGit(["src/main.ts", ".env", ".omega/local-secret.ts"]), [apiKey]);

    assert.deepEqual(context.files.map((file) => file.path), ["src/main.ts"]);
    assert.equal(context.files[0].content.includes(apiKey), false);
    assert.ok(context.payloadBytes > Buffer.byteLength(context.files[0].content, "utf8"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("model consent defaults closed and declines without invoking analysis", async () => {
  let calls = 0;
  const notApproved = await runConsentGatedModelAnalysis(context, async () => false, async () => {
    calls += 1;
    return "should not run";
  });
  const notInteractive = await requestModelContentConsent(context, { endpoint: "https://provider.example", model: "model" }, {
    interactive: false,
    write: () => assert.fail("non-interactive consent must not print a prompt"),
    ask: async () => {
      calls += 1;
      return "SEND";
    }
  });

  assert.equal(notApproved.status, "not_approved");
  assert.equal(notInteractive, false);
  assert.equal(calls, 0);
});

test("consent preview identifies provider and exact bounded file set without source text", async () => {
  let preview = "";
  let prompt = "";
  const approved = await requestModelContentConsent(context, { endpoint: "https://provider.example", model: "safe-model" }, {
    interactive: true,
    write: (text) => { preview += text; },
    ask: async (question) => {
      prompt = question;
      return "SEND";
    }
  });

  assert.equal(approved, true);
  assert.match(preview, /https:\/\/provider\.example/);
  assert.match(preview, /src\/main\.ts/);
  assert.match(preview, /128 bytes/);
  assert.match(prompt, /one-time/);
  assert.equal(preview.includes(apiKey), false);
});

test("approved analysis uses no tools and redacts exact API-key values from request and response", async () => {
  let captured: ModelRequest | undefined;
  const provider: Pick<ModelProvider, "generate"> = {
    generate: async (request) => {
      captured = request;
      return { content: `Report included ${apiKey}` } as ModelResponse;
    }
  };
  const agent = { id: "nightowl-test", name: "NightOwl test", instructions: "Read-only analysis.", model: "nightowl", modalities: ["text"] } as AgentSpec;
  const analysis = await analyzeContextWithProvider(context, provider, agent, apiKey);

  assert.ok(captured);
  assert.deepEqual(captured.tools, []);
  assert.equal(JSON.stringify(captured).includes(apiKey), false);
  assert.equal(analysis.includes(apiKey), false);
  assert.match(analysis, /\[REDACTED\]/);
});

test("approved callback runs only after explicit consent and analysis output is redacted", async () => {
  let calls = 0;
  const result = await runConsentGatedModelAnalysis(context, async () => true, async () => {
    calls += 1;
    return `Report includes api_key=${apiKey}`;
  }, [apiKey]);

  assert.equal(calls, 1);
  assert.equal(result.status, "completed");
  assert.equal(result.analysis?.includes(apiKey), false);
  assert.match(result.analysis ?? "", /\[REDACTED\]/);
});
