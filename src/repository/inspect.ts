import { lstat, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { scanRepository, type GitRead } from "./scan.js";
import type { MaintenanceFinding, RepositoryInspection } from "../maintenance/types.js";

export interface InspectionLimits {
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
  readonly maxTotalBytes?: number;
  readonly maxFindings?: number;
}

const sourceExtensions = new Set([
  ".c", ".cc", ".cpp", ".cs", ".go", ".java", ".js", ".jsx", ".mjs", ".cjs",
  ".kt", ".php", ".py", ".rb", ".rs", ".scala", ".sh", ".swift", ".ts", ".tsx"
]);
const excludedDirectories = new Set([
  ".git", ".omega", ".tirion", ".agents", "node_modules", "dist", "build", "coverage", "runs", "vendor"
]);
const sensitiveNamePart = /(?:^|[._-])(?:secret|secrets|credential|credentials|token|password|private[-_]?key)(?:$|[._-])/i;
const markerPattern = /^\s*(?:\/\/|\/\*|\*|#)\s*(TODO|FIXME)\b/i;

export interface InspectedSourceFile {
  readonly path: string;
  readonly content: string;
}

export interface SourceFileCollection {
  readonly scan: ReturnType<typeof scanRepository>;
  readonly files: readonly InspectedSourceFile[];
  readonly filesSkipped: number;
}

export async function inspectRepository(
  repositoryPath: string,
  gitRead?: GitRead,
  limits: InspectionLimits = {}
): Promise<RepositoryInspection> {
  const collection = await collectRepositorySourceFiles(repositoryPath, gitRead, limits);
  const findings: MaintenanceFinding[] = [];
  const maxFindings = positiveLimit(limits.maxFindings, 200);
  for (const file of collection.files) {
    collectMarkerFindings(file.path, file.content, findings, maxFindings);
    if (findings.length >= maxFindings) break;
  }
  return {
    scan: collection.scan,
    sourceFilesInspected: collection.files.length,
    filesSkipped: collection.filesSkipped,
    findings
  };
}

export async function collectRepositorySourceFiles(
  repositoryPath: string,
  gitRead?: GitRead,
  limits: InspectionLimits = {}
): Promise<SourceFileCollection> {
  const scan = scanRepository(repositoryPath, gitRead);
  const root = await realpath(scan.repositoryPath);
  const maxFiles = positiveLimit(limits.maxFiles, 500);
  const maxFileBytes = positiveLimit(limits.maxFileBytes, 128 * 1024);
  const maxTotalBytes = positiveLimit(limits.maxTotalBytes, 2 * 1024 * 1024);
  const files: InspectedSourceFile[] = [];
  let filesSkipped = 0;
  let totalBytes = 0;

  for (const relativePath of scan.files) {
    if (files.length >= maxFiles) {
      filesSkipped += 1;
      continue;
    }
    const segments = safeRelativeSegments(relativePath);
    if (!segments || segments.some((segment) => excludedDirectories.has(segment.toLowerCase())) ||
        isSensitiveFileName(segments.at(-1) ?? "") || !sourceExtensions.has(path.posix.extname(segments.at(-1) ?? "").toLowerCase())) {
      filesSkipped += 1;
      continue;
    }

    const candidate = path.resolve(root, ...segments);
    if (!isWithinRoot(root, candidate)) {
      filesSkipped += 1;
      continue;
    }

    try {
      const linkInfo = await lstat(candidate);
      if (!linkInfo.isFile() || linkInfo.isSymbolicLink() || linkInfo.size > maxFileBytes ||
          totalBytes + linkInfo.size > maxTotalBytes) {
        filesSkipped += 1;
        continue;
      }
      const resolved = await realpath(candidate);
      if (!isWithinRoot(root, resolved)) {
        filesSkipped += 1;
        continue;
      }
      const fileInfo = await stat(resolved);
      if (!fileInfo.isFile() || fileInfo.size > maxFileBytes || totalBytes + fileInfo.size > maxTotalBytes) {
        filesSkipped += 1;
        continue;
      }
      const content = await readFile(resolved);
      if (content.byteLength > maxFileBytes || totalBytes + content.byteLength > maxTotalBytes) {
        filesSkipped += 1;
        continue;
      }
      totalBytes += content.byteLength;
      files.push({ path: relativePath.replaceAll("\\", "/"), content: new TextDecoder("utf-8", { fatal: true }).decode(content) });
    } catch {
      // Unreadable, changing, or non-UTF-8 files are skipped without surfacing their contents.
      filesSkipped += 1;
    }
  }
  return { scan, files, filesSkipped };
}

function safeRelativeSegments(value: string): string[] | undefined {
  const normalized = value.replaceAll("\\", "/");
  if (!normalized || normalized.startsWith("/") || /^[a-z]:\//i.test(normalized)) return undefined;
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return undefined;
  return segments;
}

function isWithinRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function isSensitiveFileName(name: string): boolean {
  return name.toLowerCase().startsWith(".env") || /^id_(?:rsa|ed25519)$/i.test(name) || sensitiveNamePart.test(name);
}

function collectMarkerFindings(
  filePath: string,
  source: string,
  findings: MaintenanceFinding[],
  maxFindings: number
): void {
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length && findings.length < maxFindings; index += 1) {
    const match = markerPattern.exec(lines[index]);
    if (!match) continue;
    const marker = match[1].toUpperCase();
    findings.push({
      id: `${filePath}:${index + 1}:${marker.toLowerCase()}`,
      category: "code_smell",
      severity: "low",
      title: `Unresolved ${marker} marker`,
      filePath,
      line: index + 1,
      evidence: `${marker} marker found; source text is not included in the report.`,
      suggestedFix: "Confirm the work item is still relevant, then resolve it or remove the marker."
    });
  }
}

function positiveLimit(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Inspection limits must be positive safe integers.");
  return value;
}
