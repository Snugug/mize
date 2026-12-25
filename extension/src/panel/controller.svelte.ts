/**
 * Reactive Svelte 5 side panel controller:
 * coordinates tab scraping, Prompt API lifecycle, dish photo loading,
 * inline recipe editing, `.mizerecipe` download, and single-recipe QR sync.
 */
import type { ImportedRecipeFields } from '$lib/import/schema';
import type { ImageRecord, RecipeGroup, RecipeRecord } from '$lib/types';
import { groupScrapedRecipe } from '../ai/group-recipe';
import {
  checkPromptApiAvailability,
  downloadPromptModel,
  type PromptApiAvailability,
} from '../ai/prompt-api';
import {
  mapStructuredFallback,
  NotARecipeError,
  PromptApiUnavailableError,
} from '../ai/recipe-schema';
import {
  getActiveTab,
  isSupportedPageUrl,
  scrapeActiveTab,
} from '../scrape/tab-scraper';
import { UnsupportedPageError, type ScrapedPage } from '../scrape/types';
import {
  buildRecipeRecord,
  createDraftFromImported,
  downloadMizeRecipeFile,
  withAddedGroup,
  withMovedGroup,
  withRemovedGroup,
  withUpdatedGroup,
  type ExtensionDraft,
} from './draft';
import { PhotoLoader } from './photo-loader.svelte';
import { SyncSessionStore } from './sync-session.svelte';
import { attachTabWatcher, type TabWatcherHandle } from './tab-watcher';

export type PanelView =
  | 'scraping'
  | 'grouping'
  | 'editing'
  | 'model-download'
  | 'model-unavailable'
  | 'unsupported-page'
  | 'not-a-recipe'
  | 'error';

function extractHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export class SidePanelController {
  view = $state<PanelView>('scraping');
  availability = $state<PromptApiAvailability>('available');
  downloadPercent = $state<number | null>(null);
  downloading = $state(false);
  needsDownloadGesture = $state(false);
  errorMessage = $state('');

  tabHost = $state('');
  tabUrl = $state('');
  tabChanged = $state(false);

  scraped = $state<ScrapedPage | null>(null);
  draft = $state<ExtensionDraft | null>(null);
  downloaded = $state(false);

  photo = new PhotoLoader();
  sync = new SyncSessionStore();

  private tabWatcher: TabWatcherHandle | undefined;
  private activeAbort: AbortController | undefined;
  private runSeq = 0;
  private downloadResetTimer: ReturnType<typeof setTimeout> | undefined;
  private onPageHideRef: (() => void) | undefined;

  get hasStructuredFallback(): boolean {
    const s = this.scraped?.structured;
    return Boolean(s && s.ingredients.length > 0 && s.instructions.length > 0);
  }

  get canExport(): boolean {
    return Boolean(this.draft && this.draft.name.trim().length > 0);
  }

  async init(): Promise<void> {
    await this.sync.loadSettings();
    this.tabWatcher = await attachTabWatcher((url) => {
      if (url !== this.tabUrl && this.draft) {
        this.tabChanged = true;
      }
    });
    if (typeof window !== 'undefined') {
      this.onPageHideRef = () => this.dispose();
      window.addEventListener('pagehide', this.onPageHideRef);
    }
    await this.scrapeAndGroup();
  }

  dispose(): void {
    this.activeAbort?.abort();
    this.sync.stop();
    this.photo.dispose();
    this.tabWatcher?.dispose();
    clearTimeout(this.downloadResetTimer);
    if (typeof window !== 'undefined' && this.onPageHideRef) {
      window.removeEventListener('pagehide', this.onPageHideRef);
    }
  }

  cancelActive(): void {
    this.activeAbort?.abort();
    this.activeAbort = undefined;
    this.downloading = false;
    if (this.draft) {
      this.view = 'editing';
    } else {
      this.view = 'error';
      this.errorMessage = 'Cancelled.';
    }
  }

  async scrapeAndGroup(): Promise<void> {
    const seq = ++this.runSeq;
    this.activeAbort?.abort();
    const ac = new AbortController();
    this.activeAbort = ac;

    this.sync.stop();
    this.tabChanged = false;
    this.errorMessage = '';
    this.view = 'scraping';

    try {
      const tab = await getActiveTab(this.tabWatcher?.getWindowId());
      if (seq !== this.runSeq || ac.signal.aborted) return;

      if (tab?.windowId !== undefined && this.tabWatcher?.getWindowId() === undefined) {
        this.tabWatcher?.setWindowId(tab.windowId);
      }
      this.tabUrl = tab?.url ?? '';
      this.tabHost = extractHost(this.tabUrl);

      if (!tab?.id || !isSupportedPageUrl(tab.url)) {
        throw new UnsupportedPageError();
      }

      const scraped = await scrapeActiveTab(tab.id, tab.url);
      if (seq !== this.runSeq || ac.signal.aborted) return;

      this.scraped = scraped;
      this.tabHost = scraped.originHost || this.tabHost;

      const avail = await checkPromptApiAvailability();
      if (seq !== this.runSeq || ac.signal.aborted) return;
      this.availability = avail;

      if (avail === 'unavailable' || avail === 'unsupported') {
        this.view = 'model-unavailable';
        return;
      }
      if (avail === 'downloadable' || avail === 'downloading') {
        this.view = 'model-download';
        this.downloadPercent = null;
        this.needsDownloadGesture = avail === 'downloadable';
        if (avail === 'downloading') {
          void this.startModelDownload();
        }
        return;
      }

      await this.runGrouping(scraped, seq, ac.signal);
    } catch (err) {
      if (seq !== this.runSeq || ac.signal.aborted) return;
      this.handleFailure(err);
    }
  }

  async startModelDownload(): Promise<void> {
    const seq = this.runSeq;
    this.activeAbort?.abort();
    const ac = new AbortController();
    this.activeAbort = ac;

    this.downloading = true;
    this.needsDownloadGesture = false;
    this.errorMessage = '';
    this.view = 'model-download';

    try {
      await downloadPromptModel({
        signal: ac.signal,
        onProgress: (pct) => {
          if (seq === this.runSeq) this.downloadPercent = pct;
        },
      });
      if (seq !== this.runSeq || ac.signal.aborted) return;
      this.downloading = false;
      this.availability = 'available';
      if (this.scraped) {
        await this.runGrouping(this.scraped, seq, ac.signal);
      } else {
        await this.scrapeAndGroup();
      }
    } catch (err) {
      if (seq !== this.runSeq || ac.signal.aborted) return;
      this.downloading = false;
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        this.needsDownloadGesture = true;
        this.view = 'model-download';
        return;
      }
      this.handleFailure(err);
    }
  }

  useStructuredFallback(): void {
    if (!this.scraped) return;
    try {
      const fields = mapStructuredFallback(this.scraped);
      this.applyImportedFields(fields, this.scraped.imageCandidates);
    } catch (err) {
      this.handleFailure(err);
    }
  }

  private async runGrouping(
    scraped: ScrapedPage,
    seq: number,
    signal: AbortSignal,
  ): Promise<void> {
    this.view = 'grouping';
    const fields = await groupScrapedRecipe(scraped, {
      signal,
      onDownloadProgress: (pct) => {
        if (seq === this.runSeq) this.downloadPercent = pct;
      },
    });
    if (seq !== this.runSeq || signal.aborted) return;
    this.applyImportedFields(fields, scraped.imageCandidates);
  }

  private applyImportedFields(
    fields: ImportedRecipeFields,
    candidates: string[],
  ): void {
    this.draft = createDraftFromImported(fields);
    this.photo.setCandidates(candidates);
    this.view = 'editing';
  }

  private handleFailure(err: unknown): void {
    if (err instanceof UnsupportedPageError) {
      this.view = 'unsupported-page';
      this.errorMessage = err.message;
    } else if (err instanceof PromptApiUnavailableError) {
      this.view = 'model-unavailable';
      this.errorMessage = err.message;
    } else if (err instanceof NotARecipeError) {
      this.view = 'not-a-recipe';
      this.errorMessage = err.message;
    } else {
      this.view = 'error';
      this.errorMessage =
        err instanceof Error && err.message
          ? err.message
          : 'Could not clip this recipe.';
    }
  }

  updateDraftField<K extends keyof ExtensionDraft>(
    key: K,
    value: ExtensionDraft[K],
  ): void {
    if (this.draft) this.draft = { ...this.draft, [key]: value };
  }

  updateGroup(index: number, next: RecipeGroup): void {
    if (this.draft) this.draft = withUpdatedGroup(this.draft, index, next);
  }

  moveGroup(index: number, delta: -1 | 1): void {
    if (this.draft) this.draft = withMovedGroup(this.draft, index, delta);
  }

  removeGroup(index: number): void {
    if (this.draft) this.draft = withRemovedGroup(this.draft, index);
  }

  addGroup(): void {
    if (this.draft) this.draft = withAddedGroup(this.draft);
  }

  private async prepareExportPayload(): Promise<{
    recipe: RecipeRecord;
    image?: ImageRecord;
  } | null> {
    if (!this.draft || !this.canExport) return null;
    const image = await this.photo.ensureReady();
    const snapshot = $state.snapshot(this.draft);
    const { recipe, updatedAt } = buildRecipeRecord(snapshot, image?.hash);
    this.draft = { ...this.draft, lastUpdatedAt: updatedAt };
    return { recipe, image };
  }

  async downloadRecipe(): Promise<void> {
    const payload = await this.prepareExportPayload();
    if (!payload) return;
    await downloadMizeRecipeFile(payload.recipe, payload.image);
    this.downloaded = true;
    clearTimeout(this.downloadResetTimer);
    this.downloadResetTimer = setTimeout(() => {
      this.downloaded = false;
    }, 2200);
  }

  async openSync(): Promise<void> {
    const payload = await this.prepareExportPayload();
    if (!payload) return;
    this.sync.start(payload.recipe, payload.image);
  }
}
