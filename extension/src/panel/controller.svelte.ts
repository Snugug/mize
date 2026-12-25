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
import { mapStructuredFallback } from '../ai/recipe-schema';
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
import {
  classifyPanelError,
  extractHost,
  isNotAllowedError,
} from './errors';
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

export class SidePanelController {
  view = $state<PanelView>('scraping');
  availability = $state<PromptApiAvailability>('available');
  downloadPercent = $state<number | null>(null);
  downloading = $state(false);
  errorMessage = $state('');

  tabHost = $state('');
  tabUrl = $state('');
  tabChanged = $state(false);

  scraped = $state<ScrapedPage | null>(null);
  draft = $state<ExtensionDraft | null>(null);
  downloaded = $state(false);
  exporting = $state(false);

  photo = new PhotoLoader();
  sync = new SyncSessionStore();

  private tabWatcher: TabWatcherHandle | undefined;
  private activeAbort: AbortController | undefined;
  private runSeq = 0;
  private disposed = false;
  private downloadResetTimer: ReturnType<typeof setTimeout> | undefined;
  private onPageHideRef: (() => void) | undefined;

  get hasStructuredFallback(): boolean {
    const s = this.scraped?.structured;
    return Boolean(s && s.ingredients.length > 0 && s.instructions.length > 0);
  }

  get canExport(): boolean {
    return Boolean(
      this.draft &&
        this.draft.name.trim().length > 0 &&
        !this.photo.loading &&
        !this.exporting,
    );
  }

  async init(): Promise<void> {
    await this.sync.loadSettings();
    if (this.disposed) return;

    const watcher = await attachTabWatcher((url) => {
      if (this.disposed || url === this.tabUrl) return;
      if (this.draft) {
        this.tabChanged = true;
      } else if (
        isSupportedPageUrl(url) &&
        this.view !== 'scraping' &&
        this.view !== 'grouping' &&
        !this.downloading
      ) {
        void this.scrapeAndGroup();
      }
    });
    if (this.disposed) {
      watcher.dispose();
      return;
    }
    this.tabWatcher = watcher;

    if (typeof window !== 'undefined') {
      this.onPageHideRef = () => this.dispose();
      window.addEventListener('pagehide', this.onPageHideRef);
    }
    await this.scrapeAndGroup();
  }

  dispose(): void {
    this.disposed = true;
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
    if (this.disposed) return;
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
      if (this.disposed || seq !== this.runSeq || ac.signal.aborted) return;

      if (tab?.windowId !== undefined && this.tabWatcher?.getWindowId() === undefined) {
        this.tabWatcher?.setWindowId(tab.windowId);
      }
      this.tabUrl = tab?.url ?? '';
      this.tabHost = extractHost(this.tabUrl);

      if (!tab?.id || !isSupportedPageUrl(tab.url)) {
        throw new UnsupportedPageError();
      }

      const scraped = await scrapeActiveTab(tab.id, tab.url);
      if (this.disposed || seq !== this.runSeq || ac.signal.aborted) return;

      this.scraped = scraped;
      this.tabHost = scraped.originHost || this.tabHost;

      const avail = await checkPromptApiAvailability();
      if (this.disposed || seq !== this.runSeq || ac.signal.aborted) return;
      this.availability = avail;

      if (avail === 'unavailable' || avail === 'unsupported') {
        this.view = 'model-unavailable';
        return;
      }
      if (avail === 'downloadable' || avail === 'downloading') {
        this.view = 'model-download';
        this.downloadPercent = null;
        if (avail === 'downloading') {
          void this.startModelDownload();
        }
        return;
      }

      await this.runGrouping(scraped, seq, ac.signal);
    } catch (err) {
      if (this.disposed || seq !== this.runSeq || ac.signal.aborted) return;
      this.handleFailure(err);
    }
  }

  async startModelDownload(): Promise<void> {
    if (this.disposed) return;
    const seq = this.runSeq;
    this.activeAbort?.abort();
    const ac = new AbortController();
    this.activeAbort = ac;

    this.downloading = true;
    this.errorMessage = '';
    this.view = 'model-download';

    try {
      await downloadPromptModel({
        signal: ac.signal,
        onProgress: (pct) => {
          if (!this.disposed && seq === this.runSeq) this.downloadPercent = pct;
        },
      });
      if (this.disposed || seq !== this.runSeq || ac.signal.aborted) return;
      this.downloading = false;
      this.availability = 'available';
      if (this.scraped) {
        await this.runGrouping(this.scraped, seq, ac.signal);
      } else {
        await this.scrapeAndGroup();
      }
    } catch (err) {
      if (this.disposed || seq !== this.runSeq || ac.signal.aborted) return;
      this.downloading = false;
      if (isNotAllowedError(err)) {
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
        if (!this.disposed && seq === this.runSeq) this.downloadPercent = pct;
      },
    });
    if (this.disposed || seq !== this.runSeq || signal.aborted) return;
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
    const classified = classifyPanelError(err);
    this.view = classified.view;
    this.errorMessage = classified.message;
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
    if (!this.draft || this.draft.name.trim().length === 0) return null;
    const seq = this.runSeq;
    const image = await this.photo.ensureReady();
    if (this.disposed || seq !== this.runSeq || this.view !== 'editing' || !this.draft) {
      return null;
    }
    const snapshot = $state.snapshot(this.draft);
    const { recipe, updatedAt } = buildRecipeRecord(snapshot, image?.hash);
    this.draft = { ...this.draft, lastUpdatedAt: updatedAt };
    return { recipe, image };
  }

  async downloadRecipe(): Promise<void> {
    if (this.exporting) return;
    this.exporting = true;
    try {
      const payload = await this.prepareExportPayload();
      if (!payload) return;
      await downloadMizeRecipeFile(payload.recipe, payload.image);
      this.downloaded = true;
      clearTimeout(this.downloadResetTimer);
      this.downloadResetTimer = setTimeout(() => {
        this.downloaded = false;
      }, 2200);
    } catch (err) {
      if (!this.disposed) this.handleFailure(err);
    } finally {
      this.exporting = false;
    }
  }

  async openSync(): Promise<void> {
    if (this.exporting) return;
    this.exporting = true;
    try {
      const payload = await this.prepareExportPayload();
      if (!payload) return;
      this.sync.start(payload.recipe, payload.image);
    } catch (err) {
      if (!this.disposed) this.handleFailure(err);
    } finally {
      this.exporting = false;
    }
  }
}
