import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectRepository, type InspectionLimits } from "../src/repository/inspect.js";
import type { GitRead } from "../src/repository/scan.js";

function mockGit(files: readonly string[]): GitRead {
  return (_root, args) => {
    if (args[0] === "rev-parse") return `${"a".repeat(40)}\n`;
    if (args[0] === "status") return " M src/main.ts\n";
    if (args[0] === "ls-files") return `${files.join("\n")}\n`;
    throw new Error("unexpected Git command");
  };
}

test("repository inspection skips sensitive, generated, escaped, and oversized files without exposing source", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-inspect-"));
  try {
    await mkdir(path.join(root, "src"), { recursive: true });
    const secret = "sample-secret-value-which-must-not-appear";
    await writeFile(path.join(root, "src", "main.ts"), `// TODO: OMEGA_MODEL_API_KEY=${secret}\n// FIXME: inspect this later\nexport const ready = true;\nexport const label = "TODO";\n`);
    await writeFile(path.join(root, "src", "oversized.ts"), `export const large = "${"x".repeat(200)}";\n`);
    const files = [
      "src/main.ts", "src/oversized.ts", "src/private-key.ts", ".env", ".omega/local-secret.ts",
      "node_modules/dependency.ts", "runs/log.ts", "../outside.ts", "C:/outside.ts"
    ];
    const limits: InspectionLimits = { maxFileBytes: 180, maxTotalBytes: 512 };
    const inspection = await inspectRepository(root, mockGit(files), limits);
    const reportText = JSON.stringify(inspection);

    assert.equal(inspection.sourceFilesInspected, 1);
    assert.equal(inspection.findings.length, 2);
    assert.deepEqual(inspection.findings.map((finding) => finding.line), [1, 2]);
    assert.ok(inspection.filesSkipped >= 8);
    assert.equal(reportText.includes(secret), false);
    assert.match(reportText, /Unresolved TODO marker/);
    assert.match(reportText, /Unresolved FIXME marker/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("repository inspection skips a symlink that points outside the repository", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-inspect-link-root-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "nightowl-inspect-link-outside-"));
  try {
    await mkdir(path.join(root, "src"), { recursive: true });
    const outsideFile = path.join(outside, "outside.ts");
    await writeFile(outsideFile, "export const outside = true;\\n");
    try {
      await symlink(outsideFile, path.join(root, "src", "linked.ts"), "file");
    } catch {
      context.skip("file symlink creation is unavailable in this environment");
      return;
    }
    const inspection = await inspectRepository(root, mockGit(["src/linked.ts"]));
    assert.equal(inspection.sourceFilesInspected, 0);
    assert.equal(inspection.filesSkipped, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("repository inspection rejects invalid limits", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nightowl-inspect-limit-"));
  try {
    await assert.rejects(inspectRepository(root, mockGit([]), { maxFiles: 0 }), /positive safe integers/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
