/**
 * Reactive Svelte 5 side panel controller:
 * manual start, abortable scraping/Prompt API grouping, silent background photo loading,
 * inline recipe editing, `.mizerecipe` download, and single-recipe QR sync.
 */
import type { ImportedRecipeFields } from '$lib/import/schema';
import type { ImageRecord, RecipeGroup, RecipeRecord } from '$lib/types';
import { groupScrapedRecipe } from '../ai/group-recipe';
import {
  checkPromptApiAvailability,
  destroyCachedPromptSession,
  downloadPromptModel,
  type PromptApiAvailability,
} from '../ai/prompt-api';
import { mapStructuredFallback } from '../ai/recipe-schema';
import {
  getActiveTab,
  isSupportedPageUrl,
  scrapeActiveTab,
} from '../scrape/tab-scraper';
import { UnsupportedPageError, type ScrapedPage } from '$lib/scrape/types';
import {
  buildRecipeRecord,
  createDraftFromImported,
  withAddedGroup,
  withMovedGroup,
  withRemovedGroup,
  withUpdatedGroup,
  type ExtensionDraft,
} from './draft';
import { classifyPanelError, isNotAllowedError } from './errors';
import { PhotoLoader } from './photo-loader.svelte';
import { SyncSessionStore, type ExportAction } from './sync-session.svelte';
import { attachTabWatcher, type TabWatcherHandle } from './tab-watcher';

export type { ExportAction };

function pageIdentity(url: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return url;
  }
}

export type PanelView =
  | 'idle'
  | 'scraping'
  | 'grouping'
  | 'editing'
  | 'model-download'
  | 'model-unavailable'
  | 'unsupported-page'
  | 'not-a-recipe'
  | 'error';

export class SidePanelController {
  view = $state<PanelView>('idle');
  availability = $state<PromptApiAvailability>('available');
  downloadPercent = $state<number | null>(null);
  downloading = $state(false);
  errorMessage = $state('');

  tabUrl = $state('');
  scrapedUrl = $state('');
  tabChanged = $state(false);

  scraped = $state<ScrapedPage | null>(null);
  draft = $state<ExtensionDraft | null>(null);

  photo = new PhotoLoader();
  sync = new SyncSessionStore();

  private tabWatcher: TabWatcherHandle | undefined;
  private activeAbort: AbortController | undefined;
  private runSeq = 0;
  private disposed = false;
  private onPageHideRef: (() => void) | undefined;

  get hasStructuredFallback(): boolean {
    const s = this.scraped?.structured;
    return Boolean(s && s.ingredients.length > 0 && s.instructions.length > 0);
  }

  get canExport(): boolean {
    return Boolean(
      this.draft && this.draft.name.trim().length > 0 && !this.sync.exporting,
    );
  }

  async init(): Promise<void> {
    if (this.disposed) return;

    const watcher = await attachTabWatcher((url) => {
      if (this.disposed) return;
      this.tabUrl = url;
      const nextId = pageIdentity(url);
      this.tabChanged = Boolean(
        this.scrapedUrl && nextId && nextId !== this.scrapedUrl,
      );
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

    const tab = await getActiveTab(this.tabWatcher.getWindowId()).catch(
      () => null,
    );
    if (this.disposed) return;
    if (tab?.windowId !== undefined && this.tabWatcher.getWindowId() === undefined) {
      this.tabWatcher.setWindowId(tab.windowId);
    }
    this.tabUrl = tab?.url ?? '';
  }

  dispose(): void {
    this.disposed = true;
    this.activeAbort?.abort();
    destroyCachedPromptSession();
    this.sync.dispose();
    this.photo.dispose();
    this.tabWatcher?.dispose();
    if (typeof window !== 'undefined' && this.onPageHideRef) {
      window.removeEventListener('pagehide', this.onPageHideRef);
    }
  }

  cancelActive(): void {
    this.runSeq += 1;
    this.activeAbort?.abort();
    this.activeAbort = undefined;
    this.downloading = false;
    this.view = this.draft ? 'editing' : 'idle';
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

      if (!tab?.id || !isSupportedPageUrl(tab.url)) {
        throw new UnsupportedPageError();
      }

      const scraped = await scrapeActiveTab(tab.id, tab.url);
      if (this.disposed || seq !== this.runSeq || ac.signal.aborted) return;

      this.scraped = scraped;
      this.scrapedUrl = pageIdentity(tab.url || scraped.url);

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

  private async prepareExportPayload(
    action: ExportAction,
  ): Promise<{ recipe: RecipeRecord; image?: ImageRecord } | null> {
    if (!this.draft || this.draft.name.trim().length === 0) return null;
    const seq = this.runSeq;
    if (this.photo.loading && !this.photo.removed) {
      this.sync.preparing = action;
    }

    const image = await this.photo.ensureReady();
    if (this.sync.preparing === action) this.sync.preparing = null;

    if (
      this.disposed ||
      seq !== this.runSeq ||
      this.view !== 'editing' ||
      !this.draft
    ) {
      return null;
    }
    const snapshot = $state.snapshot(this.draft);
    const { recipe, updatedAt } = buildRecipeRecord(snapshot, image?.hash);
    this.draft = { ...this.draft, lastUpdatedAt: updatedAt };
    return { recipe, image };
  }

  async runExport(action: ExportAction): Promise<void> {
    if (this.sync.exporting) return;
    this.sync.exporting = action;
    try {
      const payload = await this.prepareExportPayload(action);
      if (!payload) return;
      if (action === 'download') {
        await this.sync.download(payload.recipe, payload.image);
      } else {
        this.sync.start(payload.recipe, payload.image);
      }
    } catch (err) {
      if (!this.disposed) this.handleFailure(err);
    } finally {
      this.sync.preparing = null;
      this.sync.exporting = null;
    }
  }
}
