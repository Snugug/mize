export interface ResolveVersionOptions {
  env?: Record<string, string | undefined>;
  cwd?: string;
  commitCount?: number;
}

export function assertValidCwsVersion(version: string): string;
export function resolveExtensionVersion(
  baseVersion: string,
  options?: ResolveVersionOptions,
): string;
