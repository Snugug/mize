/**
 * Classic-script content extractor entry injected via `chrome.scripting.executeScript({ files })`.
 * Bundled by `vite.content.config.ts` with a completion-value footer returning `ScrapedPage`.
 */
import { extractRecipeFromDocument } from './dom-extractor';

export default extractRecipeFromDocument(document, location.href);
