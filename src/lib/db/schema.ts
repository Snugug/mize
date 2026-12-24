/**
 * Declarative IndexedDB store and index schema for the Mize cookbook database.
 */

export interface IndexSpec {
  keyPath: string;
  multiEntry?: boolean;
}

export interface StoreSpec {
  keyPath: string;
  indexes: Record<string, IndexSpec>;
}

export const DB_NAME = 'mize-recipes';
export const DB_VERSION = 4;

export const STORES = {
  recipes: 'recipes',
  meals: 'meals',
  sessions: 'sessions',
  images: 'images',
  drafts: 'drafts',
  secrets: 'secrets',
  grocery: 'grocery',
} as const;

export const SCHEMA: Record<string, StoreSpec> = {
  [STORES.recipes]: {
    keyPath: 'id',
    indexes: {
      updatedAt: { keyPath: 'updatedAt' },
      name: { keyPath: 'name' },
      favorite: { keyPath: 'favorite' },
      rating: { keyPath: 'rating' },
    },
  },
  [STORES.meals]: {
    keyPath: 'id',
    indexes: {
      updatedAt: { keyPath: 'updatedAt' },
    },
  },
  [STORES.sessions]: {
    keyPath: 'key',
    indexes: {
      updatedAt: { keyPath: 'updatedAt' },
    },
  },
  [STORES.images]: {
    keyPath: 'hash',
    indexes: {},
  },
  [STORES.drafts]: {
    keyPath: 'key',
    indexes: {
      updatedAt: { keyPath: 'updatedAt' },
    },
  },
  [STORES.secrets]: {
    keyPath: 'id',
    indexes: {},
  },
  [STORES.grocery]: {
    keyPath: 'id',
    indexes: {},
  },
};
