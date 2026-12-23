import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ApprovedCheckName, MaintenanceCheckResult } from "./maintenance/types.js";
import { runApprovedChecks } from "./maintenance/checks.js";
import { CheckpointStore } from "./state/checkpoints.js";

export interface OvernightCycle {
  readonly number: number;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly checks: readonly MaintenanceCheckResult[];
}

export interface OvernightState {
  readonly version: 1;
  readonly runId: string;
  readonly repositoryPath: string;
  readonly startTime: string;
  readonly finishTime?: string;
  readonly durationMs: number;
  readonly intervalMs: number;
  readonly checks: readonly ApprovedCheckName[];
  readonly status: "running" | "completed";
  readonly recovered: boolean;
  readonly activeCycleStartedAt?: string;
  readonly cycles: readonly OvernightCycle[];
}

export interface OvernightOptions {
  readonly durationMs: number;
  readonly intervalMs: number;
  readonly checks: readonly ApprovedCheckName[];
}

export interface OvernightDependencies {
  readonly now?: () => Date;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly executeChecks?: typeof runApprovedChecks;
  readonly runRoot?: string;
}

const stateFileName = "overnight-state.json";
const reportFileName = "morning-report.md";
const approvedNames = new Set<ApprovedCheckName>(["test", "typecheck", "scaffold"]);

export async function runOvernight(
  store: CheckpointStore,
  runId: string,
  repositoryPath: string,
  options: OvernightOptions,
  dependencies: OvernightDependencies = {}
): Promise<OvernightState> {
  validateOptions(options);
  validateRunId(runId);
  const now = dependencies.now ?? (() => new Date());
  const sleep = dependencies.sleep ?? defaultSleep;
  const executeChecks = dependencies.executeChecks ?? runApprovedChecks;
  const state: OvernightState = {
    version: 1,
    runId,
    repositoryPath: path.resolve(repositoryPath),
    startTime: now().toISOString(),
    durationMs: options.durationMs,
    intervalMs: options.intervalMs,
    checks: [...new Set(options.checks)],
    status: "running",
    recovered: false,
    cycles: []
  };
  const runRoot = dependencies.runRoot ?? "runs";
  await saveState(store, state, runRoot);
  return continueRun(store, state, { now, sleep, executeChecks, runRoot }, false);
}

export async function resumeOvernight(
  store: CheckpointStore,
  runId: string,
  dependencies: OvernightDependencies = {}
): Promise<OvernightState> {
  validateRunId(runId);
  const runRoot = dependencies.runRoot ?? "runs";
  const state = await loadState(store, runId, runRoot);
  if (state.status === "completed") {
    await writeMorningReport(store, state, runRoot);
    return state;
  }
  const now = dependencies.now ?? (() => new Date());
  const sleep = dependencies.sleep ?? defaultSleep;
  const executeChecks = dependencies.executeChecks ?? runApprovedChecks;
  const recovered: OvernightState = { ...state, recovered: true };
  await saveState(store, recovered, runRoot);
  return continueRun(store, recovered, { now, sleep, executeChecks, runRoot }, true);
}

export function validateOptions(options: OvernightOptions): void {
  if (!Number.isSafeInteger(options.durationMs) || options.durationMs < 1) {
    throw new Error("Overnight duration must be a positive safe integer in milliseconds.");
  }
  if (!Number.isSafeInteger(options.intervalMs) || options.intervalMs < 1 || options.intervalMs > options.durationMs) {
    throw new Error("Overnight interval must be a positive safe integer no greater than the duration.");
  }
  if (options.checks.length === 0 || options.checks.some((name) => !approvedNames.has(name))) {
    throw new Error("Overnight requires one or more approved checks: test, typecheck, scaffold.");
  }
}

async function continueRun(
  store: CheckpointStore,
  initial: OvernightState,
  dependencies: Required<OvernightDependencies>,
  isResume: boolean
): Promise<OvernightState> {
  let state = initial;
  const deadline = Date.parse(state.startTime) + state.durationMs;
  while (dependencies.now().getTime() < deadline || state.activeCycleStartedAt) {
    const startedAt = state.activeCycleStartedAt ?? dependencies.now().toISOString();
    if (!state.activeCycleStartedAt) {
      state = { ...state, activeCycleStartedAt: startedAt };
      await saveState(store, state, dependencies.runRoot);
    }
    const checks = await dependencies.executeChecks(state.repositoryPath, state.checks);
    const cycle: OvernightCycle = {
      number: state.cycles.length + 1,
      startedAt,
      finishedAt: dependencies.now().toISOString(),
      checks
    };
    state = { ...state, cycles: [...state.cycles, cycle], activeCycleStartedAt: undefined };
    await saveState(store, state, dependencies.runRoot);
    if (dependencies.now().getTime() >= deadline) break;
    await dependencies.sleep(Math.min(state.intervalMs, deadline - dependencies.now().getTime()));
  }
  state = { ...state, status: "completed", finishTime: dependencies.now().toISOString(), recovered: state.recovered || isResume };
  await saveState(store, state, dependencies.runRoot);
  await writeMorningReport(store, state, dependencies.runRoot);
  return state;
}

async function loadState(store: CheckpointStore, runId: string, runRoot: string): Promise<OvernightState> {
  const file = path.join(runRoot, runId, stateFileName);
  const text = await readFile(file, "utf8");
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error(`Overnight state for ${runId} is invalid JSON; it was left unchanged.`); }
  if (!isOvernightState(value) || value.runId !== runId) throw new Error(`Overnight state for ${runId} has an unsupported shape.`);
  return value;
}

async function saveState(store: CheckpointStore, state: OvernightState, runRoot: string): Promise<void> {
  const directory = path.join(runRoot, state.runId);
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, stateFileName);
  const temporary = path.join(directory, `${stateFileName}.${process.pid}.tmp`);
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", flag: "w" });
  // Keep the temporary file beside its target: same-volume rename replaces an existing target on Windows and POSIX.
  await rename(temporary, target);
  await store.log(state.runId, {
    event: "overnight_progress",
    status: state.status,
    completedCycles: state.cycles.length,
    recovered: state.recovered,
    at: state.finishTime ?? state.startTime
  });
}

async function writeMorningReport(store: CheckpointStore, state: OvernightState, runRoot: string): Promise<void> {
  const checks = [...new Set(state.cycles.flatMap((cycle) => cycle.checks.map((check) => check.name)))];
  const passed = state.cycles.flatMap((cycle) => cycle.checks).filter((check) => check.passed);
  const failed = state.cycles.flatMap((cycle) => cycle.checks).filter((check) => !check.passed);
  const unfinished = state.activeCycleStartedAt
    ? `Cycle ${state.cycles.length + 1} was active at interruption and must be retried on resume.`
    : state.status === "completed" ? "None; the configured run completed." : "The run is still active; resume it with the overnight --run command.";
  const report = [
    "# NightOwl Morning Report",
    "",
    `- Run ID: ${state.runId}`,
    `- Start time: ${state.startTime}`,
    `- Finish time: ${state.finishTime ?? "Not finished"}`,
    `- Completed cycles: ${state.cycles.length}`,
    `- Interrupted/recovered: ${state.recovered ? "Yes; resumed from persisted state" : "No recovery recorded"}`,
    `- Checks performed: ${checks.length ? checks.join(", ") : "None"}`,
    `- Passed checks: ${passed.length}`,
    `- Failed checks: ${failed.length}`,
    `- Remaining or incomplete work: ${unfinished}`,
    "- Recovery limitation: an interrupted active cycle may rerun because individual checks are not independently checkpointed.",
    "",
    "## Check outcomes",
    "",
    ...(state.cycles.length ? state.cycles.flatMap((cycle) => [
      `### Cycle ${cycle.number} (${cycle.startedAt} – ${cycle.finishedAt})`,
      ...(cycle.checks.length ? cycle.checks.map((check) => `- ${check.name}: ${check.passed ? "PASSED" : "FAILED"}${check.exitCode === null ? " (execution error)" : ` (exit ${check.exitCode})`}`) : ["- No checks returned results."]),
      ""
    ]) : ["No cycles completed."]),
    ""
  ].join("\n");
  const directory = path.join(runRoot, state.runId);
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, reportFileName);
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, report, "utf8");
  // Same-directory rename replaces the previous report on Windows and POSIX.
  await rename(temporary, file);
  await store.log(state.runId, { event: "morning_report_written", path: reportFileName, at: state.finishTime });
}

function isOvernightState(value: unknown): value is OvernightState {
  if (!value || typeof value !== "object") return false;
  const state = value as Record<string, unknown>;
  if (state.version !== 1 || typeof state.runId !== "string" || typeof state.repositoryPath !== "string" ||
      !isTimestamp(state.startTime) || !Number.isSafeInteger(state.durationMs) || (state.durationMs as number) <= 0 ||
      !Number.isSafeInteger(state.intervalMs) || (state.intervalMs as number) <= 0 || (state.intervalMs as number) > (state.durationMs as number) ||
      !Array.isArray(state.checks) || state.checks.length === 0 ||
      !state.checks.every((name: unknown) => typeof name === "string" && approvedNames.has(name as ApprovedCheckName)) ||
      (state.activeCycleStartedAt !== undefined && !isTimestamp(state.activeCycleStartedAt)) ||
      (state.status !== "running" && state.status !== "completed") || typeof state.recovered !== "boolean" || !Array.isArray(state.cycles)) return false;
  if (state.status === "running" && state.finishTime !== undefined) return false;
  if (state.status === "completed" && (!isTimestamp(state.finishTime) || Date.parse(state.finishTime) < Date.parse(state.startTime) || state.activeCycleStartedAt !== undefined)) return false;
  return state.cycles.every((cycle: unknown, index: number) => {
    if (!cycle || typeof cycle !== "object") return false;
    const item = cycle as Record<string, unknown>;
    if (item.number !== index + 1 || !isTimestamp(item.startedAt) || !isTimestamp(item.finishedAt) ||
        Date.parse(item.finishedAt) < Date.parse(item.startedAt) || !Array.isArray(item.checks)) return false;
    return item.checks.every((check: unknown) => {
      if (!check || typeof check !== "object") return false;
      const result = check as Record<string, unknown>;
      return typeof result.name === "string" && state.checks instanceof Array && state.checks.includes(result.name) &&
        typeof result.passed === "boolean" && (result.exitCode === null || Number.isSafeInteger(result.exitCode)) &&
        typeof result.output === "string" && typeof result.outputTruncated === "boolean";
    });
  });
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function validateRunId(runId: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(runId)) throw new Error("Invalid run ID.");
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
