import { randomUUID } from "node:crypto";
import { CheckpointStore } from "./state/checkpoints.js";
import { startRepositoryScan, resumeRepositoryScan } from "./run-scan.js";
import { createNightOwlProvider } from "./model.js";
import agentJson from "../omega.agent.json" with { type: "json" };
import type { AgentSpec } from "@future-agi/omega-core";
import { inspectRepository } from "./repository/inspect.js";
import { runApprovedChecks } from "./maintenance/checks.js";
import { buildMaintenanceReport } from "./maintenance/report.js";

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "scan") await runScan(args);
  else if (command === "resume") await resume(args);
  else if (command === "model-smoke") await modelSmoke();
  else if (command === "maintain") await maintain(args);
  else throw new Error("Usage: scan --repo <path> | resume --run <id> | model-smoke | maintain --repo <path> [--checks test,typecheck,scaffold]");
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
  console.log(JSON.stringify(buildMaintenanceReport(inspection, checks), null, 2));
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
  } catch {
    throw new Error("Model smoke failed; provider diagnostics withheld to protect credentials.");
  }
}

function option(args: readonly string[], key: string): string | undefined {
  const index = args.indexOf(key);
  return index < 0 ? undefined : args[index + 1];
}
