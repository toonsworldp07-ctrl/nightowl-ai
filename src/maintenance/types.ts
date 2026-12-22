import type { ScanResult } from "../repository/scan.js";

export type ApprovedCheckName = "test" | "typecheck" | "scaffold";

export interface MaintenanceFinding {
  readonly id: string;
  readonly category: "code_smell" | "check_failure";
  readonly severity: "low" | "medium";
  readonly title: string;
  readonly filePath?: string;
  readonly line?: number;
  readonly evidence: string;
  readonly suggestedFix: string;
}

export interface RepositoryInspection {
  readonly scan: ScanResult;
  readonly sourceFilesInspected: number;
  readonly filesSkipped: number;
  readonly findings: readonly MaintenanceFinding[];
}

export interface MaintenanceCheckResult {
  readonly name: ApprovedCheckName;
  readonly passed: boolean;
  readonly exitCode: number | null;
  readonly output: string;
  readonly outputTruncated: boolean;
}

export interface ModelAnalysisSummary {
  readonly status: "not_approved" | "completed" | "failed";
  readonly provider: "nightowl";
  readonly filePaths: readonly string[];
  readonly payloadBytes: number;
  readonly analysis?: string;
  readonly detail?: "configuration_unavailable" | "provider_failed";
}

export interface MaintenanceReport {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly repository: {
    readonly path: string;
    readonly head: string;
    readonly status: string;
    readonly fileCount: number;
    readonly languages: readonly string[];
    readonly manifests: readonly string[];
    readonly sourceFilesInspected: number;
    readonly filesSkipped: number;
  };
  readonly checks: readonly MaintenanceCheckResult[];
  readonly findings: readonly MaintenanceFinding[];
  readonly modelAnalysis?: ModelAnalysisSummary;
}
