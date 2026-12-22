import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ApprovedCheckName, MaintenanceCheckResult } from "./types.js";

export interface CheckCommandSpec {
  readonly name: ApprovedCheckName;
  readonly executable: string;
  readonly args: readonly string[];
}

export interface CheckExecutionResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export type CheckExecutor = (spec: CheckCommandSpec, repositoryPath: string) => Promise<CheckExecutionResult>;

const maxOutputCharacters = 20_000;
const checkNames = new Set<ApprovedCheckName>(["test", "typecheck", "scaffold"]);
const trustedCheckRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function resolveApprovedChecks(repositoryPath: string, names: readonly string[]): CheckCommandSpec[] {
  const root = path.resolve(repositoryPath);
  if (root !== trustedCheckRoot) {
    throw new Error("Approved checks are restricted to the reviewed NightOwl project; checks are not executed in other repositories.");
  }
  const uniqueNames = [...new Set(names)];
  for (const name of uniqueNames) {
    if (!checkNames.has(name as ApprovedCheckName)) throw new Error(`Check is not approved: ${name}`);
  }
  return uniqueNames.map((name) => {
    const approvedName = name as ApprovedCheckName;
    if (approvedName === "test") {
      return { name: approvedName, executable: process.execPath, args: ["--import", "tsx", "--test", "test/*.test.ts"] };
    }
    if (approvedName === "typecheck") {
      return {
        name: approvedName,
        executable: process.execPath,
        args: [path.join(root, "node_modules", "typescript", "bin", "tsc"), "--noEmit"]
      };
    }
    return { name: approvedName, executable: process.execPath, args: ["--import", "tsx", "scripts/check-scaffold.ts"] };
  });
}

export async function runApprovedChecks(
  repositoryPath: string,
  names: readonly string[],
  executor: CheckExecutor = executeLocalCheck
): Promise<MaintenanceCheckResult[]> {
  const specs = resolveApprovedChecks(repositoryPath, names);
  const results: MaintenanceCheckResult[] = [];
  for (const spec of specs) {
    const result = await executor(spec, path.resolve(repositoryPath));
    const combined = [result.stdout, result.stderr].filter(Boolean).join("\n");
    const redacted = redactSensitiveOutput(combined);
    results.push({
      name: spec.name,
      passed: result.exitCode === 0,
      exitCode: result.exitCode,
      output: redacted.slice(0, maxOutputCharacters),
      outputTruncated: redacted.length > maxOutputCharacters
    });
  }
  return results;
}

export function redactSensitiveOutput(value: string): string {
  return value
    .replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/gi, "[REDACTED PRIVATE KEY]")
    .replace(/\b(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})\b/g, "[REDACTED TOKEN]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]")
    .replace(/((?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|password|credential)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1[REDACTED]");
}

function executeLocalCheck(spec: CheckCommandSpec, repositoryPath: string): Promise<CheckExecutionResult> {
  return new Promise((resolve) => {
    execFile(spec.executable, [...spec.args], {
      cwd: repositoryPath,
      shell: false,
      windowsHide: true,
      timeout: 120_000,
      maxBuffer: 256 * 1024,
      env: safeChildEnvironment()
    }, (error, stdout, stderr) => {
      const code = error && typeof error.code === "number" ? error.code : (error ? null : 0);
      resolve({ exitCode: code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

function safeChildEnvironment(): NodeJS.ProcessEnv {
  const allowedNames = new Set(["path", "systemroot", "windir", "temp", "tmp", "pathext", "home", "userprofile"]);
  const environment: NodeJS.ProcessEnv = { CI: "1", NO_COLOR: "1" };
  for (const [key, value] of Object.entries(process.env)) {
    if (allowedNames.has(key.toLowerCase()) && value !== undefined) environment[key] = value;
  }
  return environment;
}
