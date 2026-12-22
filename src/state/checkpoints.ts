import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export interface RunCheckpoint {
  readonly version: 1;
  readonly runId: string;
  readonly repositoryPath: string;
  readonly baseRevision: string;
  readonly phase: "scan" | "complete";
  readonly status: "running" | "completed" | "failed";
  readonly completedSteps: readonly string[];
  readonly pendingSteps: readonly string[];
  readonly updatedAt: string;
  readonly error?: string;
}

export class CheckpointStore {
  readonly #root: string;
  constructor(root = "runs") { this.#root = path.resolve(root); }

  async save(checkpoint: RunCheckpoint): Promise<void> {
    validateCheckpoint(checkpoint);
    const directory = this.runDirectory(checkpoint.runId);
    await mkdir(directory, { recursive: true });
    const filePath = path.join(directory, "checkpoint.json");
    const temporaryPath = path.join(directory, `checkpoint.${process.pid}.${Date.now()}.tmp`);
    await writeFile(temporaryPath, `${JSON.stringify(checkpoint, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await rename(temporaryPath, filePath);
    await this.log(checkpoint.runId, {
      event: "checkpoint_saved", phase: checkpoint.phase, status: checkpoint.status, at: checkpoint.updatedAt
    });
  }

  async load(runId: string): Promise<RunCheckpoint> {
    const filePath = path.join(this.runDirectory(runId), "checkpoint.json");
    const text = await readFile(filePath, "utf8");
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new Error(`Checkpoint for ${runId} is invalid JSON; it was left unchanged.`); }
    validateCheckpoint(value);
    if (value.runId !== runId) throw new Error("Checkpoint run ID does not match its directory.");
    return value;
  }

  async log(runId: string, event: Readonly<Record<string, unknown>>): Promise<void> {
    const directory = this.runDirectory(runId);
    await mkdir(directory, { recursive: true });
    await appendFile(path.join(directory, "events.jsonl"), `${JSON.stringify(event)}\n`, "utf8");
  }

  private runDirectory(runId: string): string {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(runId)) throw new Error("Invalid run ID.");
    return path.join(this.#root, runId);
  }
}

export function createInitialCheckpoint(runId: string, repositoryPath: string, baseRevision: string): RunCheckpoint {
  return {
    version: 1, runId, repositoryPath, baseRevision, phase: "scan", status: "running",
    completedSteps: [], pendingSteps: ["repository_scan"], updatedAt: new Date().toISOString()
  };
}

function validateCheckpoint(value: unknown): asserts value is RunCheckpoint {
  if (!value || typeof value !== "object") throw new Error("Checkpoint has an unsupported shape; it was left unchanged.");
  const item = value as Partial<RunCheckpoint>;
  if (item.version !== 1 || typeof item.runId !== "string" || typeof item.repositoryPath !== "string" ||
      typeof item.baseRevision !== "string" || (item.phase !== "scan" && item.phase !== "complete") ||
      !["running", "completed", "failed"].includes(item.status ?? "") || !Array.isArray(item.completedSteps) ||
      !Array.isArray(item.pendingSteps) || typeof item.updatedAt !== "string") {
    throw new Error("Checkpoint has an unsupported shape or version; it was left unchanged.");
  }
}
