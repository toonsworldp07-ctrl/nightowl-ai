import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

export interface ScanResult {
  readonly repositoryPath: string;
  readonly head: string;
  readonly status: string;
  readonly files: readonly string[];
  readonly languages: readonly string[];
  readonly manifests: readonly string[];
  readonly directories: readonly string[];
}

export type GitRead = (repositoryPath: string, args: readonly string[]) => string;

const languageByExtension: Readonly<Record<string, string>> = {
  ".c": "C", ".cc": "C++", ".cpp": "C++", ".cs": "C#", ".go": "Go", ".java": "Java",
  ".js": "JavaScript", ".jsx": "JavaScript", ".kt": "Kotlin", ".php": "PHP", ".py": "Python",
  ".rb": "Ruby", ".rs": "Rust", ".scala": "Scala", ".sh": "Shell", ".swift": "Swift",
  ".ts": "TypeScript", ".tsx": "TypeScript", ".vue": "Vue", ".xml": "XML"
};
const manifestNames = new Set([
  "Cargo.toml", "go.mod", "package.json", "pyproject.toml", "requirements.txt", "pom.xml",
  "build.gradle", "build.gradle.kts", "Gemfile", "composer.json", "package-lock.json", "pnpm-lock.yaml",
  "yarn.lock", "Makefile", "CMakeLists.txt", "*.sln"
]);
const blockedGitArgs = new Set(["add", "checkout", "clean", "commit", "fetch", "merge", "reset", "restore", "stash", "switch", "worktree"]);

const gitExecutable = process.platform === "win32"
  ? "C:\\Program Files\\Git\\cmd\\git.exe"
  : "/usr/bin/git";

const defaultGitRead: GitRead = (repositoryPath, args) => {
  if (!existsSync(gitExecutable)) {
    throw new Error(`Git executable not found at trusted path: ${gitExecutable}`);
  }

  return execFileSync(gitExecutable, ["-C", repositoryPath, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 15_000,
    windowsHide: true
  });
};
export function scanRepository(repositoryPath: string, gitRead: GitRead = defaultGitRead): ScanResult {
  const resolvedPath = realpathSync(repositoryPath);
  const head = gitRead(resolvedPath, ["rev-parse", "--verify", "HEAD"]).trim();
  if (!/^[0-9a-f]{40,64}$/i.test(head)) {
    throw new Error("Git returned an invalid HEAD revision.");
  }
  const status = gitRead(resolvedPath, ["status", "--porcelain=v1", "--untracked-files=normal"]).trim();
  const tracked = gitRead(resolvedPath, ["ls-files", "--cached", "--others", "--exclude-standard", "--full-name"])
    .split(/\r?\n/).map((file) => file.trim()).filter(Boolean);

  const languages = new Set<string>();
  const manifests: string[] = [];
  const directories = new Set<string>();
  for (const file of tracked) {
    const normalized = file.replaceAll("\\", "/");
    const base = path.posix.basename(normalized);
    const extension = path.posix.extname(base).toLowerCase();
    const language = languageByExtension[extension];
    if (language) languages.add(language);
    if (manifestNames.has(base) || (base.endsWith(".sln") && manifestNames.has("*.sln"))) manifests.push(normalized);
    const parts = normalized.split("/");
    for (let index = 1; index < parts.length; index += 1) directories.add(parts.slice(0, index).join("/"));
  }

  return {
    repositoryPath: resolvedPath,
    head,
    status,
    files: tracked,
    languages: [...languages].sort((a, b) => a.localeCompare(b)),
    manifests: manifests.sort((a, b) => a.localeCompare(b)),
    directories: [...directories].sort((a, b) => a.localeCompare(b))
  };
}

export function assertReadOnlyGitCommand(args: readonly string[]): void {
  if (args.length === 0 || blockedGitArgs.has(args[0])) {
    throw new Error("Scanner refused a potentially mutating Git command.");
  }
  if (args[0] !== "rev-parse" && args[0] !== "status" && args[0] !== "ls-files") {
    throw new Error("Scanner permits only Git metadata read commands.");
  }
}
