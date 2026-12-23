import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { CheckpointStore } from "./state/checkpoints.js";
import { startRepositoryScan, resumeRepositoryScan } from "./run-scan.js";
import { createNightOwlProvider } from "./model.js";
import { loadModelConfig } from "./config.js";
import { modelSmokeFailureDiagnostic } from "./model-smoke-diagnostic.js";
import agentJson from "../omega.agent.json" with { type: "json" };
import type { AgentSpec } from "@future-agi/omega-core";
import { inspectRepository } from "./repository/inspect.js";
import { runApprovedChecks } from "./maintenance/checks.js";
import { buildMaintenanceReport } from "./maintenance/report.js";
import {
  analyzeContextWithProvider,
  prepareModelContext,
  requestModelContentConsent,
  runConsentGatedModelAnalysis
} from "./maintenance/model-analysis.js";
import type { ModelAnalysisSummary } from "./maintenance/types.js";

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "scan") await runScan(args);
  else if (command === "resume") await resume(args);
  else if (command === "model-smoke") await modelSmoke();
  else if (command === "maintain") await maintain(args);
  else throw new Error("Usage: scan --repo <path> | resume --run <id> | model-smoke | maintain --repo <path> [--checks test,typecheck,scaffold] [--analyze-with-model]");
} catch (error) {
  console.error(error instanceof Error ? error.message : "NightOwl command failed.");
  process.exitCode = 1;
}

async function runScan(args: string[]): Promise<void> {
  const repositoryPath = option(args, "--repo");
  if (!repositoryPath) throw new Error("scan requires --repo <path>.");
  const runId = randomUUID();
  const result = await startRepositoryScan(new CheckpointStore(), runId, repositoryPath);
  console.log(JSON.stringify({ runId, scan: result.scan }, null, 2));
}

async function resume(args: string[]): Promise<void> {
  const runId = option(args, "--run");
  if (!runId) throw new Error("resume requires --run <id>.");
  const store = new CheckpointStore();
  const checkpoint = await store.load(runId);
  const result = await resumeRepositoryScan(store, checkpoint);
  console.log(JSON.stringify({ runId, status: result.checkpoint.status, phase: result.checkpoint.phase, completedSteps: result.checkpoint.completedSteps, pendingSteps: result.checkpoint.pendingSteps, ...(result.scan ? { scan: result.scan } : {}) }, null, 2));
}

async function maintain(args: string[]): Promise<void> {
  const repositoryPath = option(args, "--repo");
  if (!repositoryPath) throw new Error("maintain requires --repo <path>.");
  const requestedChecks = option(args, "--checks")?.split(",").map((name) => name.trim()).filter(Boolean) ?? [];
  const inspection = await inspectRepository(repositoryPath);
  const checks = await runApprovedChecks(inspection.scan.repositoryPath, requestedChecks);
  let modelAnalysis: ModelAnalysisSummary | undefined;
  if (args.includes("--analyze-with-model")) {
    let modelConfig: ReturnType<typeof loadModelConfig> | undefined;
    try {
      modelConfig = loadModelConfig();
    } catch {
      modelAnalysis = { status: "failed", provider: "nightowl", filePaths: [], payloadBytes: 0, detail: "configuration_unavailable" };
    }
    if (modelConfig) {
      const context = await prepareModelContext(inspection.scan.repositoryPath, undefined, [modelConfig.apiKey]);
      modelAnalysis = await runConsentGatedModelAnalysis(
        context,
        async () => requestExternalContentConsent(context, modelConfig),
        async (approvedContext) => {
          const provider = createNightOwlProvider();
          return analyzeContextWithProvider(approvedContext, provider, agentJson as AgentSpec, modelConfig.apiKey);
        },
        [modelConfig.apiKey]
      );
    }
  }
  console.log(JSON.stringify(buildMaintenanceReport(inspection, checks, undefined, modelAnalysis), null, 2));
}

async function requestExternalContentConsent(
  context: Awaited<ReturnType<typeof prepareModelContext>>,
  config: ReturnType<typeof loadModelConfig>
): Promise<boolean> {
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const endpoint = new URL(config.baseUrl).origin;
  const model = config.model.replace(/[\x00-\x1f\x7f]/g, "?");
  let readline: ReturnType<typeof createInterface> | undefined;
  try {
    return await requestModelContentConsent(context, { endpoint, model }, {
      interactive,
      write: (text) => { if (interactive) process.stdout.write(text); },
      ask: async (question) => {
        if (!interactive) return "";
        readline = createInterface({ input: process.stdin, output: process.stdout });
        return readline.question(question);
      }
    });
  } finally {
    readline?.close();
  }
}

async function modelSmoke(): Promise<void> {
  try {
    const provider = createNightOwlProvider();
    const response = await provider.generate({
      agent: agentJson as AgentSpec,
      messages: [{ role: "user", content: "Reply with the word ready." }],
      tools: [],
      modalities: ["text"]
    });
    console.log(JSON.stringify({ provider: provider.id, model: provider.requestModel, responseReceived: Boolean(response) }));
  } catch (error) {
    throw new Error(modelSmokeFailureDiagnostic(error));
  }
}

function option(args: readonly string[], key: string): string | undefined {
  const index = args.indexOf(key);
  return index < 0 ? undefined : args[index + 1];
}
