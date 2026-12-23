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
import { resumeOvernight, runOvernight } from "./overnight.js";
import type { ApprovedCheckName } from "./maintenance/types.js";

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "scan") await runScan(args);
  else if (command === "resume") await resume(args);
  else if (command === "model-smoke") await modelSmoke();
  else if (command === "maintain") await maintain(args);
  else if (command === "overnight") await overnight(args);
  else throw new Error("Usage: scan --repo <path> | resume --run <id> | model-smoke | maintain --repo <path> [--checks test,typecheck,scaffold] [--analyze-with-model] | overnight --repo <path> [--duration-ms <n>] [--interval-ms <n>] [--checks test,typecheck,scaffold] [--short] | overnight --run <id>");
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

async function overnight(args: string[]): Promise<void> {
  const store = new CheckpointStore();
  const runId = option(args, "--run");
  if (runId) {
    const result = await resumeOvernight(store, runId);
    console.log(JSON.stringify({ runId, status: result.status, completedCycles: result.cycles.length, recovered: result.recovered, report: `runs/${runId}/morning-report.md` }, null, 2));
    return;
  }
  const repositoryPath = option(args, "--repo");
  if (!repositoryPath) throw new Error("overnight requires --repo <path> or --run <id>.");
  const short = args.includes("--short");
  const durationMs = short ? 250 : parsePositiveInteger(option(args, "--duration-ms") ?? "21600000", "duration");
  const intervalMs = short ? 50 : parsePositiveInteger(option(args, "--interval-ms") ?? "900000", "interval");
  const checks = (option(args, "--checks") ?? "test,typecheck,scaffold").split(",").map((name) => name.trim()) as ApprovedCheckName[];
  const result = await runOvernight(store, randomUUID(), repositoryPath, { durationMs, intervalMs, checks });
  console.log(JSON.stringify({ runId: result.runId, status: result.status, completedCycles: result.cycles.length, recovered: result.recovered, report: `runs/${result.runId}/morning-report.md` }, null, 2));
}

function parsePositiveInteger(value: string, label: string): number {
  if (!/^[0-9]+$/.test(value)) throw new Error(`Overnight ${label} must be a positive integer in milliseconds.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`Overnight ${label} must be a positive safe integer in milliseconds.`);
  return parsed;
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
