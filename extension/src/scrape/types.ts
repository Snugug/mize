/**
 * Shared types and errors for active-tab recipe scraping.
 */

export interface InstructionSection {
  section?: string;
  steps: string[];
}

export interface StructuredRecipeHint {
  name?: string;
  author?: string;
  description?: string;
  yieldText?: string;
  prepMinutes?: number;
  cookMinutes?: number;
  totalMinutes?: number;
  ingredients: string[];
  instructions: InstructionSection[];
  equipment: string[];
  keywords: string[];
}

export interface ScrapedPage {
  url: string;
  title: string;
  originHost: string;
  structured: StructuredRecipeHint | null;
  pageText: string;
  imageCandidates: string[];
}

export class UnsupportedPageError extends Error {
  constructor(message = 'Open a recipe webpage to download it into Mize.') {
    super(message);
    this.name = 'UnsupportedPageError';
  }
}
