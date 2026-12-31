/**
 * Standalone recipe DOM extractor entry for native shells:
 * - iOS Safari Share Extension (`NSExtensionJavaScriptPreprocessingFile` via `ExtensionPreprocessingJS`)
 * - iOS authenticated capture `WKWebView` & Android WebView (`window.__mizeExtractRecipe()`)
 */
import { extractRecipeFromDocument } from './dom-extractor';
import type { ScrapedPage } from './types';

export function runShareExtractor(
  doc: Document = document,
  url: string = location.href,
): ScrapedPage {
  return extractRecipeFromDocument(doc, url);
}
