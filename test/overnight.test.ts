import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { CheckpointStore } from "../src/state/checkpoints.js";
import { resumeOvernight, runOvernight, validateOptions } from "../src/overnight.js";
import type { MaintenanceCheckResult } from "../src/maintenance/types.js";

const passed: MaintenanceCheckResult = { name: "test", passed: true, exitCode: 0, output: "ok", outputTruncated: false };

test("overnight executes multiple offline approved-check cycles and writes a morning report", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-overnight-"));
  try {
    let time = 0;
    let calls = 0;
    const store = new CheckpointStore(root);
    const result = await runOvernight(store, "offline-run", process.cwd(), {
      durationMs: 25,
      intervalMs: 5,
      checks: ["test"]
    }, {
      runRoot: root,
      now: () => new Date(time),
      sleep: async (milliseconds) => { time += milliseconds; },
      executeChecks: async (_repository, names) => {
        calls += 1;
        assert.deepEqual(names, ["test"]);
        time += 10;
        return [passed];
      }
    });
    assert.equal(result.status, "completed");
    assert.equal(result.cycles.length, 2);
    assert.equal(calls, 2);
    const saved = JSON.parse(await readFile(path.join(root, "offline-run", "overnight-state.json"), "utf8")) as { cycles: unknown[] };
    assert.equal(saved.cycles.length, 2);
    const report = await readFile(path.join(root, "offline-run", "morning-report.md"), "utf8");
    assert.match(report, /Run ID: offline-run/);
    assert.match(report, /Completed cycles: 2/);
    assert.match(report, /Passed checks: 2/);
    assert.match(report, /Failed checks: 0/);
    assert.match(report, /Remaining or incomplete work: None/);
    assert.match(report, /interrupted active cycle may rerun/);
    await resumeOvernight(store, "offline-run", { runRoot: root });
    assert.match(await readFile(path.join(root, "offline-run", "events.jsonl"), "utf8"), /morning_report_written/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("overnight resumes after an interrupted cycle without repeating completed cycles", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-overnight-resume-"));
  try {
    let time = 0;
    let initialCalls = 0;
    const store = new CheckpointStore(root);
    const options = { durationMs: 30, intervalMs: 10, checks: ["test"] as const };
    await assert.rejects(runOvernight(store, "recovery-run", process.cwd(), options, {
      runRoot: root,
      now: () => new Date(time),
      sleep: async (milliseconds) => { time += milliseconds; },
      executeChecks: async () => {
        initialCalls += 1;
        if (initialCalls === 2) {
          time += 5;
          throw new Error("simulated interruption");
        }
        time += 5;
        return [passed];
      }
    }), /simulated interruption/);
    const persisted = JSON.parse(await readFile(path.join(root, "recovery-run", "overnight-state.json"), "utf8")) as { cycles: unknown[] };
    assert.equal(persisted.cycles.length, 1);

    const resumed = await resumeOvernight(store, "recovery-run", {
      runRoot: root,
      now: () => new Date(time),
      sleep: async (milliseconds) => { time += milliseconds; },
      executeChecks: async () => { time += 10; return [passed]; }
    });
    assert.equal(resumed.recovered, true);
    assert.equal(resumed.cycles.length, 2);
    const report = await readFile(path.join(root, "recovery-run", "morning-report.md"), "utf8");
    assert.match(report, /Interrupted\/recovered: Yes/);
    assert.match(report, /Completed cycles: 2/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("overnight rejects malformed persisted state fields and cycles", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-overnight-invalid-"));
  try {
    let time = 0;
    const store = new CheckpointStore(root);
    await runOvernight(store, "invalid-run", process.cwd(), { durationMs: 1, intervalMs: 1, checks: ["test"] }, {
      runRoot: root,
      now: () => new Date(time),
      sleep: async (milliseconds) => { time += milliseconds; },
      executeChecks: async () => [passed]
    });
    const statePath = path.join(root, "invalid-run", "overnight-state.json");
    const original = JSON.parse(await readFile(statePath, "utf8")) as Record<string, unknown>;
    const invalidStates = [
      { ...original, durationMs: 0 },
      { ...original, intervalMs: 0 },
      { ...original, intervalMs: 2 },
      { ...original, startTime: "not-a-time" },
      { ...original, finishTime: "not-a-time" },
      { ...original, status: "unknown" },
      { ...original, cycles: [{ number: 2, startedAt: original.startTime, finishedAt: original.finishTime, checks: [passed] }] },
      { ...original, cycles: [{ number: 1, startedAt: "bad", finishedAt: original.finishTime, checks: [passed] }] },
      { ...original, cycles: [{ number: 1, startedAt: original.startTime, finishedAt: original.finishTime, checks: [{ name: "test" }] }] }
    ];
    for (const invalid of invalidStates) {
      await writeFile(statePath, JSON.stringify(invalid), "utf8");
      await assert.rejects(resumeOvernight(store, "invalid-run", { runRoot: root }), /unsupported shape/);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("child-process interruption resumes only the unfinished cycle", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-overnight-child-"));
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const moduleUrl = pathToFileURL(path.join(process.cwd(), "src", "overnight.ts")).href;
    const storeUrl = pathToFileURL(path.join(process.cwd(), "src", "state", "checkpoints.ts")).href;
    const source = `import { CheckpointStore } from ${JSON.stringify(storeUrl)};\n` +
      `import { runOvernight } from ${JSON.stringify(moduleUrl)};\n` +
      `const root = ${JSON.stringify(root)}; let calls = 0; const fixedNow = new Date();\n` +
      `const passed = { name: "test", passed: true, exitCode: 0, output: "ok", outputTruncated: false };\n` +
      `await runOvernight(new CheckpointStore(root), "child-run", process.cwd(), { durationMs: 100, intervalMs: 1, checks: ["test"] }, { runRoot: root, now: () => fixedNow, executeChecks: async () => { calls += 1; if (calls === 2) await new Promise(() => setInterval(() => {}, 1000)); return [passed]; } });\n`;
    child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
      cwd: process.cwd(),
      stdio: "ignore",
      windowsHide: true
    });
    const exited = new Promise<void>((resolve, reject) => {
      child?.once("error", reject);
      child?.once("exit", () => resolve());
    });
    const statePath = path.join(root, "child-run", "overnight-state.json");
    const deadline = Date.now() + 10_000;
    let observed = false;
    while (Date.now() < deadline && !observed) {
      try {
        const state = JSON.parse(await readFile(statePath, "utf8")) as { cycles?: unknown[]; activeCycleStartedAt?: string };
        observed = state.cycles?.length === 1 && Boolean(state.activeCycleStartedAt);
      } catch { /* Wait for child initialization and first persisted cycle. */ }
      if (!observed && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(observed, true, `child should persist one completed and one active cycle (exit=${child.exitCode})`);
    assert.equal(child.kill(), true);
    await exited;

    const persisted = JSON.parse(await readFile(statePath, "utf8")) as { startTime: string; durationMs: number };
    let resumedCalls = 0;
    const resumed = await resumeOvernight(new CheckpointStore(root), "child-run", {
      runRoot: root,
      now: () => new Date(Date.parse(persisted.startTime) + persisted.durationMs + 1),
      executeChecks: async () => { resumedCalls += 1; return [passed]; }
    });
    assert.equal(resumedCalls, 1, "resume should retry the active cycle, not a completed cycle");
    assert.equal(resumed.cycles.length, 2);
    assert.equal(resumed.cycles[0].number, 1);
    assert.equal(resumed.recovered, true);
  } finally {
    if (child && child.exitCode === null) child.kill();
    await rm(root, { recursive: true, force: true });
  }
});

test("overnight rejects invalid durations and intervals", () => {
  assert.throws(() => validateOptions({ durationMs: 0, intervalMs: 1, checks: ["test"] }), /duration must be/);
  assert.throws(() => validateOptions({ durationMs: 100, intervalMs: 0, checks: ["test"] }), /interval must be/);
  assert.throws(() => validateOptions({ durationMs: 100, intervalMs: 101, checks: ["test"] }), /interval must be/);
  assert.throws(() => validateOptions({ durationMs: 100, intervalMs: 10, checks: [] }), /one or more approved checks/);
});
