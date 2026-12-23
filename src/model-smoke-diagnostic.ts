export function modelSmokeFailureDiagnostic(error: unknown): string {
  const status = safeNumericProperty(error, "status");
  return status === undefined
    ? "Model smoke failed."
    : `Model smoke failed (HTTP status: ${status}).`;
}

function safeNumericProperty(value: unknown, key: string): number | undefined {
  const property = ownDataProperty(value, key);
  return typeof property === "number" && Number.isInteger(property) && property >= 100 && property <= 599
    ? property
    : undefined;
}

function ownDataProperty(value: unknown, key: string): unknown {
  if ((typeof value !== "object" || value === null) && typeof value !== "function") return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && "value" in descriptor ? descriptor.value : undefined;
}
