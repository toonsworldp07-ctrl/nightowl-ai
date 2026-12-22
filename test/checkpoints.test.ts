import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CheckpointStore, createInitialCheckpoint } from "../src/state/checkpoints.js";
import { resumeRepositoryScan, startRepositoryScan } from "../src/run-scan.js";
import type { ScanResult } from "../src/repository/scan.js";

test("checkpoint survives reload and resumes from recorded pending work after simulated crash", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-checkpoint-"));
  try {
    const store = new CheckpointStore(root);
    const checkpoint = createInitialCheckpoint("run-1", "C:/repo", "a".repeat(40));
    await store.save(checkpoint);
    await store.log("run-1", { event: "simulated_process_exit" });
    const recovered = await store.load("run-1");
    assert.deepEqual(recovered.completedSteps, []);
    assert.deepEqual(recovered.pendingSteps, ["repository_scan"]);
    assert.match(await readFile(path.join(root, "run-1", "events.jsonl"), "utf8"), /simulated_process_exit/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("invalid checkpoint is rejected and not overwritten", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-checkpoint-"));
  try {
    const directory = path.join(root, "run-2");
    await import("node:fs/promises").then(({ mkdir }) => mkdir(directory, { recursive: true }));
    const file = path.join(directory, "checkpoint.json");
    const original = "{not valid json";
    await writeFile(file, original);
    await assert.rejects(new CheckpointStore(root).load("run-2"), /invalid JSON/);
    assert.equal(await readFile(file, "utf8"), original);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("scan checkpoint is written before work and resumes after simulated interruption", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-resume-"));
  try {
    const store = new CheckpointStore(root);
    let calls = 0;
    const scanner = (): ScanResult => {
      calls += 1;
      if (calls === 1) throw new Error("simulated process interruption");
      return { repositoryPath: "C:/repo", head: "b".repeat(40), status: "", files: [], languages: [], manifests: [], directories: [] };
    };
    await assert.rejects(startRepositoryScan(store, "run-recovery", "C:/repo", scanner), /interruption/);
    const pending = await store.load("run-recovery");
    assert.equal(pending.status, "running");
    const recovered = await resumeRepositoryScan(store, pending, scanner);
    assert.equal(recovered.checkpoint.status, "completed");
    assert.deepEqual(recovered.checkpoint.completedSteps, ["repository_scan"]);
    const noRepeat = await resumeRepositoryScan(store, recovered.checkpoint, scanner);
    assert.equal(noRepeat.scan, undefined);
    assert.equal(calls, 2);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("checkpoint refuses path-like run IDs", async () => {
  const store = new CheckpointStore("runs");
  await assert.rejects(store.load("../escape"), /Invalid run ID/);
});
