import path from "node:path";
import { CheckpointStore, createInitialCheckpoint, type RunCheckpoint } from "./state/checkpoints.js";
import { scanRepository, type ScanResult } from "./repository/scan.js";

export type RepositoryScanner = (repositoryPath: string) => ScanResult;

export async function startRepositoryScan(
  store: CheckpointStore,
  runId: string,
  repositoryPath: string,
  scanner: RepositoryScanner = scanRepository
): Promise<{ checkpoint: RunCheckpoint; scan: ScanResult }> {
  const initial = createInitialCheckpoint(runId, path.resolve(repositoryPath), "pending");
  await store.save(initial);
  return finishScan(store, initial, scanner);
}

export async function resumeRepositoryScan(
  store: CheckpointStore,
  checkpoint: RunCheckpoint,
  scanner: RepositoryScanner = scanRepository
): Promise<{ checkpoint: RunCheckpoint; scan?: ScanResult }> {
  if (checkpoint.status !== "running" || !checkpoint.pendingSteps.includes("repository_scan")) {
    return { checkpoint };
  }
  return finishScan(store, checkpoint, scanner);
}

async function finishScan(
  store: CheckpointStore,
  checkpoint: RunCheckpoint,
  scanner: RepositoryScanner
): Promise<{ checkpoint: RunCheckpoint; scan: ScanResult }> {
  const scan = scanner(checkpoint.repositoryPath);
  await store.log(checkpoint.runId, {
    event: "repository_scanned", head: scan.head, fileCount: scan.files.length, at: new Date().toISOString()
  });
  const completed: RunCheckpoint = {
    ...checkpoint,
    baseRevision: scan.head,
    phase: "complete",
    status: "completed",
    completedSteps: [...new Set([...checkpoint.completedSteps, "repository_scan"])],
    pendingSteps: checkpoint.pendingSteps.filter((step) => step !== "repository_scan"),
    updatedAt: new Date().toISOString()
  };
  await store.save(completed);
  return { checkpoint: completed, scan };
}
