import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { buildMaintenanceReport } from "../src/maintenance/report.js";
import { redactSensitiveOutput, resolveApprovedChecks, runApprovedChecks, type CheckCommandSpec } from "../src/maintenance/checks.js";
import type { MaintenanceCheckResult, RepositoryInspection } from "../src/maintenance/types.js";

const inspection: RepositoryInspection = {
  scan: {
    repositoryPath: "C:/repo",
    head: "a".repeat(40),
    status: "",
    files: ["src/main.ts"],
    languages: ["TypeScript"],
    manifests: ["package.json"],
    directories: ["src"]
  },
  sourceFilesInspected: 1,
  filesSkipped: 0,
  findings: [{
    id: "src/main.ts:1:todo",
    category: "code_smell",
    severity: "low",
    title: "Unresolved TODO marker",
    filePath: "src/main.ts",
    line: 1,
    evidence: "TODO marker found; source text is not included in the report.",
    suggestedFix: "Confirm the work item is still relevant, then resolve it or remove the marker."
  }]
};

test("only named approved checks resolve to fixed local Node commands", () => {
  const root = process.cwd();
  const specs = resolveApprovedChecks(root, ["test", "typecheck", "scaffold", "test"]);
  assert.deepEqual(specs.map((spec) => spec.name), ["test", "typecheck", "scaffold"]);
  assert.ok(specs.every((spec) => spec.executable === process.execPath));
  assert.ok(specs.every((spec) => !("shell" in spec)));
  assert.equal(specs[1].args[0], path.join(root, "node_modules", "typescript", "bin", "tsc"));
  assert.throws(() => resolveApprovedChecks(root, ["install"]), /not approved/);
  assert.throws(() => resolveApprovedChecks(path.join(root, "other-repository"), ["test"]), /restricted to the reviewed NightOwl project/);
});

test("approved check results are bounded and redact credentials before entering reports", async () => {
  const calls: CheckCommandSpec[] = [];
  const sentinel = "test-only-secret-sentinel";
  const results = await runApprovedChecks(process.cwd(), ["test"], async (spec) => {
    calls.push(spec);
    return { exitCode: 1, stdout: `OMEGA_MODEL_API_KEY=${sentinel}\n${"x".repeat(25_000)}`, stderr: "" };
  });

  assert.equal(calls.length, 1);
  assert.equal(results[0].passed, false);
  assert.equal(results[0].outputTruncated, true);
  assert.equal(results[0].output.includes(sentinel), false);
  assert.match(results[0].output, /OMEGA_MODEL_API_KEY=\[REDACTED\]/);
});

test("report distinguishes observed findings and approved check failures", () => {
  const checks: MaintenanceCheckResult[] = [{ name: "typecheck", passed: false, exitCode: 2, output: "bounded output", outputTruncated: false }];
  const report = buildMaintenanceReport(inspection, checks, "2026-12-22T00:00:00.000Z");

  assert.equal(report.schemaVersion, 1);
  assert.equal(report.generatedAt, "2026-12-22T00:00:00.000Z");
  assert.deepEqual(report.findings.map((finding) => finding.category), ["code_smell", "check_failure"]);
  assert.match(report.findings[1].evidence, /code 2/);
});

test("common token and private-key output forms are redacted", () => {
  const output = redactSensitiveOutput("Bearer abc.def.ghi\n-----BEGIN PRIVATE KEY-----\nprivate-data\n-----END PRIVATE KEY-----");
  assert.equal(output.includes("abc.def.ghi"), false);
  assert.equal(output.includes("private-data"), false);
  assert.match(output, /REDACTED/);
});
