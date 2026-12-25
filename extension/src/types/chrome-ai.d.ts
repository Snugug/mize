/**
 * Ambient type declarations for Chrome Extensions MV3 APIs and Chrome's on-device Prompt API (`LanguageModel`).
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

interface LanguageModelParams {
  defaultTopK: number;
  maxTopK: number;
  defaultTemperature: number;
  maxTemperature: number;
}

interface LanguageModelDownloadProgressEvent extends Event {
  readonly loaded: number;
  readonly total: number;
}

interface LanguageModelCreateMonitor extends EventTarget {
  addEventListener(
    type: 'downloadprogress',
    listener: (event: LanguageModelDownloadProgressEvent) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
}

interface LanguageModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface LanguageModelAvailabilityOptions {
  expectedInputs?: LanguageModelExpectedIO[];
  expectedOutputs?: LanguageModelExpectedIO[];
}

interface LanguageModelCreateOptions extends LanguageModelAvailabilityOptions {
  temperature?: number;
  topK?: number;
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
  readonly inputUsage?: number;
  readonly inputQuota?: number;
  prompt(
    input: string | LanguageModelMessage[],
    options?: LanguageModelPromptOptions,
  ): Promise<string>;
  measureContextUsage?(
    input: string | LanguageModelMessage[],
    options?: LanguageModelPromptOptions,
  ): Promise<number>;
  measureInputUsage?(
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
  params?(): Promise<LanguageModelParams | null>;
  create(options?: LanguageModelCreateOptions): Promise<LanguageModelSession>;
}

declare var LanguageModel: LanguageModelStatic | undefined;

declare namespace chrome {
  namespace runtime {
    interface InstalledDetails {
      reason: string;
    }
    const onInstalled: {
      addListener(callback: (details: InstalledDetails) => void): void;
    };
  }

  namespace sidePanel {
    function setPanelBehavior(behavior: {
      openPanelOnActionClick?: boolean;
    }): Promise<void>;
    function open(options: { windowId?: number; tabId?: number }): Promise<void>;
  }

  namespace windows {
    interface ChromeWindow {
      id?: number;
    }
    function getCurrent(): Promise<ChromeWindow>;
  }

  namespace tabs {
    interface Tab {
      id?: number;
      windowId?: number;
      active?: boolean;
      url?: string;
      title?: string;
    }
    interface TabActiveInfo {
      tabId: number;
      windowId: number;
    }
    interface TabChangeInfo {
      status?: string;
      url?: string;
      title?: string;
    }
    function query(queryInfo: {
      active?: boolean;
      currentWindow?: boolean;
      windowId?: number;
    }): Promise<Tab[]>;
    const onActivated: {
      addListener(callback: (activeInfo: TabActiveInfo) => void): void;
      removeListener(callback: (activeInfo: TabActiveInfo) => void): void;
    };
    const onUpdated: {
      addListener(
        callback: (tabId: number, changeInfo: TabChangeInfo, tab: Tab) => void,
      ): void;
      removeListener(
        callback: (tabId: number, changeInfo: TabChangeInfo, tab: Tab) => void,
      ): void;
    };
  }

  namespace scripting {
    interface InjectionResult<T = unknown> {
      frameId: number;
      result?: T;
    }
    function executeScript<T = unknown>(injection: {
      target: { tabId: number; allFrames?: boolean };
      files?: string[];
    }): Promise<InjectionResult<T>[]>;
  }

  namespace storage {
    interface StorageArea {
      get(
        keys?: string | string[] | Record<string, unknown> | null,
      ): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    const local: StorageArea;
  }
}
