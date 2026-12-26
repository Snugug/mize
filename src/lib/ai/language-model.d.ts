/**
 * Ambient type declarations for Chrome's shipped on-device Prompt API (`LanguageModel`, Chrome 148+).
 * Shared by both the Mize web app (`tsconfig.json`) and Chrome extension (`tsconfig.extension.json`).
 */

type LanguageModelAvailability =
  | 'unavailable'
  | 'downloadable'
  | 'downloading'
  | 'available';

interface LanguageModelExpectedIO {
  type: 'text' | 'image' | 'audio';
  languages?: string[];
}

type LanguageModelImageValue =
  | Blob
  | ImageBitmap
  | OffscreenCanvas
  | HTMLCanvasElement
  | HTMLImageElement
  | ImageData;

type LanguageModelContentPart =
  | { type: 'text'; value: string }
  | { type: 'image'; value: LanguageModelImageValue };

interface LanguageModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | LanguageModelContentPart[];
  prefix?: boolean;
}

interface LanguageModelDownloadProgressEvent extends Event {
  readonly loaded: number;
  readonly total?: number;
}

interface LanguageModelCreateMonitor extends EventTarget {
  addEventListener(
    type: 'downloadprogress',
    listener: (event: LanguageModelDownloadProgressEvent) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
}

interface LanguageModelAvailabilityOptions {
  expectedInputs?: LanguageModelExpectedIO[];
  expectedOutputs?: LanguageModelExpectedIO[];
}

interface LanguageModelCreateOptions extends LanguageModelAvailabilityOptions {
  initialPrompts?: LanguageModelMessage[];
  monitor?: (monitor: LanguageModelCreateMonitor) => void;
}

interface LanguageModelPromptOptions {
  responseConstraint?: Record<string, unknown> | RegExp;
  omitResponseConstraintInput?: boolean;
  signal?: AbortSignal;
}

interface LanguageModelSession {
  readonly contextUsage?: number;
  readonly contextWindow?: number;
  prompt(
    input: string | LanguageModelMessage[],
    options?: LanguageModelPromptOptions,
  ): Promise<string>;
  promptStreaming?(
    input: string | LanguageModelMessage[],
    options?: LanguageModelPromptOptions,
  ): AsyncIterable<string>;
  measureContextUsage?(
    input: string | LanguageModelMessage[],
    options?: LanguageModelPromptOptions,
  ): Promise<number>;
  clone?(): Promise<LanguageModelSession>;
  destroy(): void;
}

interface LanguageModelStatic {
  availability(
    options?: LanguageModelAvailabilityOptions,
  ): Promise<LanguageModelAvailability>;
  create(options?: LanguageModelCreateOptions): Promise<LanguageModelSession>;
}

declare var LanguageModel: LanguageModelStatic | undefined;
