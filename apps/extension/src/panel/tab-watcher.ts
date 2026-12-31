/**
 * Multi-window-safe Chrome active-tab watcher for the Side Panel.
 * Tracks `currentWindowId` so tab activity in other windows never triggers false banners.
 */
import { getActiveTab } from '../scrape/tab-scraper';

export interface TabWatcherHandle {
  getWindowId: () => number | undefined;
  setWindowId: (id: number | undefined) => void;
  dispose: () => void;
}

export async function attachTabWatcher(
  onUrlChanged: (url: string) => void,
): Promise<TabWatcherHandle> {
  let windowId: number | undefined;

  if (typeof globalThis.chrome === 'undefined') {
    return {
      getWindowId: () => windowId,
      setWindowId: (id) => {
        windowId = id;
      },
      dispose: () => {},
    };
  }

  try {
    const win = await chrome.windows?.getCurrent();
    windowId = win?.id;
  } catch {
    // Fallback to active tab windowId once queried
  }

  const notifyIfRelevant = async (knownTab?: chrome.tabs.Tab): Promise<void> => {
    const tab = knownTab ?? (await getActiveTab(windowId));
    if (tab?.url) onUrlChanged(tab.url);
  };

  const onActivated = (info: chrome.tabs.TabActiveInfo): void => {
    if (windowId !== undefined && info.windowId !== windowId) return;
    void notifyIfRelevant();
  };

  const onUpdated = (
    _tabId: number,
    info: chrome.tabs.TabChangeInfo,
    tab: chrome.tabs.Tab,
  ): void => {
    if (!tab.active) return;
    if (windowId !== undefined && tab.windowId !== windowId) return;
    if (info.url || info.status === 'complete') {
      void notifyIfRelevant(tab);
    }
  };

  chrome.tabs?.onActivated?.addListener(onActivated);
  chrome.tabs?.onUpdated?.addListener(onUpdated);

  return {
    getWindowId: () => windowId,
    setWindowId: (id) => {
      windowId = id;
    },
    dispose: () => {
      chrome.tabs?.onActivated?.removeListener(onActivated);
      chrome.tabs?.onUpdated?.removeListener(onUpdated);
    },
  };
}
