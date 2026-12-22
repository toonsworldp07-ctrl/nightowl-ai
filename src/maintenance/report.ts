import type { MaintenanceCheckResult, MaintenanceFinding, MaintenanceReport, ModelAnalysisSummary, RepositoryInspection } from "./types.js";

export function buildMaintenanceReport(
  inspection: RepositoryInspection,
  checks: readonly MaintenanceCheckResult[],
  generatedAt = new Date().toISOString(),
  modelAnalysis?: ModelAnalysisSummary
): MaintenanceReport {
  const failedCheckFindings: MaintenanceFinding[] = checks
    .filter((check) => !check.passed)
    .map((check) => ({
      id: `check:${check.name}`,
      category: "check_failure",
      severity: "medium",
      title: `Approved check failed: ${check.name}`,
      evidence: `The ${check.name} check exited with ${check.exitCode === null ? "an execution error" : `code ${check.exitCode}`}.`,
      suggestedFix: "Review the bounded check output and verify the reported failure before making a change."
    }));

  return {
    schemaVersion: 1,
    generatedAt,
    repository: {
      path: inspection.scan.repositoryPath,
      head: inspection.scan.head,
      status: inspection.scan.status,
      fileCount: inspection.scan.files.length,
      languages: inspection.scan.languages,
      manifests: inspection.scan.manifests,
      sourceFilesInspected: inspection.sourceFilesInspected,
      filesSkipped: inspection.filesSkipped
    },
    checks,
    findings: [...inspection.findings, ...failedCheckFindings],
    ...(modelAnalysis ? { modelAnalysis } : {})
  };
}
