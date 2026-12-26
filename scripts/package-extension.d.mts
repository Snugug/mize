export interface PackagedExtensionResult {
  manifest: {
    manifest_version: number;
    name: string;
    version: string;
    description?: string;
  };
  version: string;
  zipPath: string;
  byteLength: number;
  fileCount: number;
}

export function validateDistManifest(
  distDir: string,
): Promise<PackagedExtensionResult['manifest']>;

export function packageExtension(
  distDir?: string,
  outPath?: string,
): Promise<PackagedExtensionResult>;
