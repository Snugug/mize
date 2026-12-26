/**
 * Ambient type declarations for Chrome Extensions MV3 APIs.
 * Chrome 148+ Prompt API (`LanguageModel`) ambient types live in `src/lib/ai/language-model.d.ts`.
 */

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
}
