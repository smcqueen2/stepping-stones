/** Treat provider JSON as untrusted until the fields a calculation uses are checked. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function asArray(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

export function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export type ProviderFetch = (url: string, options?: RequestInit) => Promise<Response>;
export type FetchJson = (url: string) => Promise<unknown>;
