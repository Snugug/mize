export interface BundleVerificationResult {
  ok: boolean;
  scannedFiles: number;
  violations: string[];
}

export interface NativeTargetsVerificationResult {
  ok: boolean;
  summary: Array<{ target: 'ios' | 'android'; scannedFiles: number }>;
  violations: string[];
}

export const FORBIDDEN_NATIVE_PATTERNS: ReadonlyArray<{
  name: string;
  pattern: RegExp;
}>;

export function verifyNativeBundle(
  bundleDir: string,
  label?: string,
): Promise<BundleVerificationResult>;

export function verifyNativeTargets(options?: {
  repoRoot?: string;
  targets?: Array<'ios' | 'android'>;
}): Promise<NativeTargetsVerificationResult>;
