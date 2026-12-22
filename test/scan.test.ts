import assert from "node:assert/strict";
import test from "node:test";
import { assertReadOnlyGitCommand, scanRepository, type GitRead } from "../src/repository/scan.js";

const revision = "a".repeat(40);
const calls: string[][] = [];
const mockGit: GitRead = (_root, args) => {
  calls.push([...args]);
  if (args[0] === "rev-parse") return `${revision}\n`;
  if (args[0] === "status") return " M src/main.ts\n?? lib/util.py\n";
  if (args[0] === "ls-files") return "src/main.ts\npackage.json\nREADME.md\nlib/util.py\n";
  throw new Error("unexpected command");
};

test("scanner gathers Git and structure metadata without mutating commands", () => {
  calls.length = 0;
  const scan = scanRepository(process.cwd(), mockGit);
  assert.equal(scan.head, revision);
  assert.equal(scan.status, "M src/main.ts\n?? lib/util.py");
  assert.deepEqual(scan.languages, ["Python", "TypeScript"]);
  assert.deepEqual(scan.manifests, ["package.json"]);
  assert.deepEqual(scan.directories, ["lib", "src"]);
  assert.deepEqual(calls.map((call) => call[0]), ["rev-parse", "status", "ls-files"]);
  for (const call of calls) assertReadOnlyGitCommand(call);
});

test("scanner command policy rejects every mutating or unapproved Git operation", () => {
  for (const args of [["reset", "--hard"], ["checkout", "--", "file"], ["push"], ["worktree", "add"]]) {
    assert.throws(() => assertReadOnlyGitCommand(args));
  }
});
