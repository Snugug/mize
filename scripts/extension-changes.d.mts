export interface DetectExtensionChangesOptions {
  before?: string;
  sha?: string;
  cwd?: string;
}

export interface ExtensionChangeResult {
  changed: boolean;
  matchedFiles: string[];
  reason: string;
}

export interface ExtensionMetadata extends ExtensionChangeResult {
  version: string;
  zip: string;
  sha: string;
}

export function isExtensionPath(filePath: string): boolean;
export function detectExtensionChanges(
  options?: DetectExtensionChangesOptions,
): ExtensionChangeResult;
export function writeExtensionMetadata(
  options?: DetectExtensionChangesOptions & {
    outPath?: string;
    eventName?: string;
  },
): Promise<ExtensionMetadata>;
