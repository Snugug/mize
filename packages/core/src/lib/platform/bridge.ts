/**
 * Frozen Native Bridge v1 TypeScript contract and runtime bridge detection
 * for iOS (WKScriptMessageHandler) and Android (@JavascriptInterface).
 */
import type { PutSecretResult } from '$lib/db/secrets';
import type { ScrapedPage } from '$lib/scrape/types';
import type {
  CookSessionRecord,
  GroceryListRecord,
  MealRecord,
  MergeSummary,
  RecipeDraftRecord,
  RecipeRecord,
  SerializedImageRecord,
} from '$lib/types';

export type NativeErrorCode =
  | 'UNKNOWN_METHOD'
  | 'INVALID_PARAMS'
  | 'INTERNAL_ERROR'
  | 'CANCELLED'
  | 'PERMISSION_DENIED'
  | 'QUOTA_EXCEEDED'
  | 'LLM_UNAVAILABLE'
  | 'LLM_NOT_READY'
  | 'LLM_CONTEXT_EXCEEDED'
  | 'LLM_CANCELLED'
  | 'LLM_GENERATION_FAILED'
  | 'AUTH_UNCONFIGURED'
  | 'AUTH_CANCELLED'
  | 'AUTH_SCOPE_DENIED'
  | 'AUTH_REVOKED'
  | 'AUTH_INTERACTION_REQUIRED'
  | 'AUTH_NETWORK_ERROR'
  | 'AUTH_FAILED'
  | 'NET_FAILED';

export interface NativeBridgeError {
  code: NativeErrorCode;
  name: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface NativeStorageInfo {
  usageBytes: number;
  availableBytes: number;
  persisted: boolean;
}

export type NativeLlmAvailability =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

export interface LlmPromptTextParams {
  systemPrompt: string;
  prompt: string;
  responseSchema?: Record<string, unknown>;
  requestId: string;
  maxOutputChars?: number;
}

export interface LlmPromptTextResult {
  text: string;
}

export interface ScannedRecipePage {
  text: string;
  imageBase64?: string;
  mimeType?: string;
}

export interface ScanRecipePagesParams {
  maxPages?: number;
  includeImages?: boolean;
}

export interface ScanRecipePagesResult {
  cancelled: boolean;
  pages: ScannedRecipePage[];
}

export interface OcrImagesParams {
  images: Array<{ base64: string; mimeType: string }>;
}

export interface OcrImagesResult {
  pages: Array<{ text: string }>;
}

export interface NativeDriveStatus {
  configured: boolean;
  signedIn: boolean;
  email?: string;
  expiresAt?: number;
}

export interface NativeDriveSignInParams {
  interactive: boolean;
  loginHint?: string;
  forceAccountPicker?: boolean;
}

export interface NativeDriveTokenResult {
  accessToken: string;
  expiresAt: number;
  email?: string;
}

export interface NetFetchUrlResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  html: string;
  needsAuth?: boolean;
}

export interface NetFetchImageResult {
  ok: boolean;
  base64?: string;
  mimeType?: string;
  byteLength?: number;
}

export type NetCaptureAuthPageResult =
  | { cancelled: true }
  | { cancelled: false; page: ScrapedPage };

export type NativeHandoffPayload =
  | { kind: 'scraped-page'; page: ScrapedPage }
  | { kind: 'url'; url: string; title?: string }
  | { kind: 'text'; text: string }
  | {
      kind: 'images';
      images: Array<{
        base64: string;
        mimeType: string;
        filename?: string;
      }>;
    }
  | {
      kind: 'file';
      filename: string;
      content: string;
    };

export interface NativeHandoffEnvelope {
  id: string;
  receivedAt: number;
  payload: NativeHandoffPayload;
}

export type NativeFeatureFlagName =
  | 'byokGemini'
  | 'nativeLlm'
  | 'nativeDb'
  | 'nativeDriveAuth'
  | 'nativeOcrScanner'
  | 'nativeWakeLock'
  | 'nativeFileShare'
  | 'nativeUrlFetch'
  | 'nativeQrScanner'
  | 'nativeShareTarget'
  | 'serviceWorker'
  | 'selfHostedFonts';

export interface NativeCapabilities {
  platform: 'ios' | 'android';
  osVersion: string;
  appVersion: string;
  buildNumber: string;
  llmAvailability: NativeLlmAvailability;
  llmProvider: 'apple-foundation-models' | 'mlkit-genai-nano' | 'none';
  hasDocumentScanner: boolean;
  hasQrScanner: boolean;
  driveAuthConfigured: boolean;
  flagOverrides?: Partial<Record<NativeFeatureFlagName, boolean>>;
}

export interface NativeMergeArchiveParams {
  recipes: RecipeRecord[];
  meals: MealRecord[];
  images: SerializedImageRecord[];
  grocery?: GroceryListRecord;
  sessions?: CookSessionRecord[];
}

export interface NativeMethodMap {
  // db.* (32)
  'db.allRecipes': {
    params: { includeDeleted?: boolean };
    result: RecipeRecord[];
  };
  'db.getRecipe': {
    params: { id: string };
    result: RecipeRecord | null;
  };
  'db.putRecipe': {
    params: { recipe: RecipeRecord };
    result: null;
  };
  'db.deleteRecipe': {
    params: { id: string; now?: number };
    result: null;
  };
  'db.allMeals': {
    params: { includeDeleted?: boolean };
    result: MealRecord[];
  };
  'db.getMeal': {
    params: { id: string };
    result: MealRecord | null;
  };
  'db.putMeal': {
    params: { meal: MealRecord };
    result: null;
  };
  'db.deleteMeal': {
    params: { id: string; now?: number };
    result: null;
  };
  'db.allSessions': {
    params: Record<string, never>;
    result: CookSessionRecord[];
  };
  'db.getSession': {
    params: { key: string };
    result: CookSessionRecord | null;
  };
  'db.putSession': {
    params: { session: CookSessionRecord };
    result: null;
  };
  'db.deleteSession': {
    params: { key: string };
    result: null;
  };
  'db.getDraft': {
    params: { key: string };
    result: RecipeDraftRecord | null;
  };
  'db.putDraft': {
    params: { draft: RecipeDraftRecord };
    result: null;
  };
  'db.deleteDraft': {
    params: { key: string };
    result: null;
  };
  'db.allDraftKeys': {
    params: Record<string, never>;
    result: string[];
  };
  'db.getImage': {
    params: { hash: string };
    result: SerializedImageRecord | null;
  };
  'db.putImage': {
    params: { image: SerializedImageRecord };
    result: null;
  };
  'db.allImageHashes': {
    params: Record<string, never>;
    result: string[];
  };
  'db.getImagesByHashes': {
    params: { hashes: string[] };
    result: SerializedImageRecord[];
  };
  'db.getGroceryList': {
    params: Record<string, never>;
    result: GroceryListRecord | null;
  };
  'db.putGroceryList': {
    params: { grocery: GroceryListRecord };
    result: null;
  };
  'db.mergeArchive': {
    params: NativeMergeArchiveParams;
    result: MergeSummary;
  };
  'db.pruneOrphanImages': {
    params: Record<string, never>;
    result: number;
  };
  'db.hasSecret': {
    params: { name: string };
    result: boolean;
  };
  'db.putSecret': {
    params: { name: string; plaintext: string };
    result: PutSecretResult;
  };
  'db.getSecret': {
    params: { name: string };
    result: string | null;
  };
  'db.deleteSecret': {
    params: { name: string };
    result: null;
  };
  'db.getSyncMeta': {
    params: { key: string };
    result: string | null;
  };
  'db.putSyncMeta': {
    params: { key: string; valueJson: string };
    result: null;
  };
  'db.deleteSyncMeta': {
    params: { key: string };
    result: null;
  };
  'db.getStorageInfo': {
    params: Record<string, never>;
    result: NativeStorageInfo;
  };

  // llm.* (4)
  'llm.availability': {
    params: Record<string, never>;
    result: NativeLlmAvailability;
  };
  'llm.download': {
    params: Record<string, never>;
    result: { status: NativeLlmAvailability };
  };
  'llm.promptText': {
    params: LlmPromptTextParams;
    result: LlmPromptTextResult;
  };
  'llm.cancel': {
    params: { requestId: string };
    result: null;
  };

  // scanner.* (2)
  'scanner.scanRecipePages': {
    params: ScanRecipePagesParams;
    result: ScanRecipePagesResult;
  };
  'scanner.ocrImages': {
    params: OcrImagesParams;
    result: OcrImagesResult;
  };

  // auth.* (3)
  'auth.driveStatus': {
    params: Record<string, never>;
    result: NativeDriveStatus;
  };
  'auth.driveSignIn': {
    params: NativeDriveSignInParams;
    result: NativeDriveTokenResult;
  };
  'auth.driveSignOut': {
    params: { revoke?: boolean };
    result: null;
  };

  // net.* (4)
  'net.fetchUrl': {
    params: { url: string; timeoutMs?: number };
    result: NetFetchUrlResult;
  };
  'net.fetchImage': {
    params: { url: string; maxBytes?: number };
    result: NetFetchImageResult;
  };
  'net.captureAuthenticatedPage': {
    params: { url: string };
    result: NetCaptureAuthPageResult;
  };
  'net.clearSiteLogins': {
    params: Record<string, never>;
    result: null;
  };

  // share.* (1)
  'share.consumePendingHandoffs': {
    params: Record<string, never>;
    result: { items: NativeHandoffEnvelope[] };
  };

  // wakelock.* (1)
  'wakelock.set': {
    params: { enabled: boolean };
    result: { active: boolean };
  };

  // files.* (1)
  'files.share': {
    params: { filename: string; content: string; mimeType: string };
    result: { outcome: 'shared' | 'cancelled' };
  };

  // qr.* (1)
  'qr.scanSyncCode': {
    params: Record<string, never>;
    result: { code?: string; url?: string; cancelled?: boolean };
  };

  // app.* (4)
  'app.getInitialDeepLink': {
    params: Record<string, never>;
    result: { url: string | null };
  };
  'app.backHandled': {
    params: { token: string; handled: boolean };
    result: null;
  };
  'app.openExternalUrl': {
    params: { url: string };
    result: null;
  };
  'app.getCapabilities': {
    params: Record<string, never>;
    result: NativeCapabilities;
  };
}

export type NativeMethodName = keyof NativeMethodMap;

export interface NativeBridgeRequest<
  M extends NativeMethodName = NativeMethodName,
> {
  id: string;
  method: M;
  params: NativeMethodMap[M]['params'];
}

export interface NativeEventMap {
  'native:handoff': NativeHandoffEnvelope;
  'app.deepLink': { url: string };
  'app.backPressed': { token: string };
  'llm:downloadProgress': { fraction: number };
}

export type NativeEventName = keyof NativeEventMap;

interface WebKitMessageHandler {
  postMessage(message: unknown): void;
}

interface AndroidBridge {
  postMessage(json: string): void;
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        mizeBridge?: WebKitMessageHandler;
      };
    };
    MizeAndroidBridge?: AndroidBridge;
    __mizeNativeCallback?: (
      id: string,
      ok: boolean,
      resultOrError: unknown,
    ) => void;
    __mizeNativeEvent?: (
      eventName: NativeEventName,
      payload: unknown,
    ) => void;
  }
}

export function hasIosBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.webkit?.messageHandlers?.mizeBridge?.postMessage === 'function'
  );
}

export function hasAndroidBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.MizeAndroidBridge?.postMessage === 'function'
  );
}

export function isNativeBridgeAvailable(): boolean {
  return hasIosBridge() || hasAndroidBridge();
}

export function getNativePlatform(): 'ios' | 'android' | null {
  if (hasIosBridge()) return 'ios';
  if (hasAndroidBridge()) return 'android';
  return null;
}

export function postNativeBridgeMessage(json: string): void {
  if (hasIosBridge()) {
    window.webkit!.messageHandlers!.mizeBridge!.postMessage(json);
    return;
  }
  if (hasAndroidBridge()) {
    window.MizeAndroidBridge!.postMessage(json);
    return;
  }
  throw new Error('Native bridge is not available.');
}
