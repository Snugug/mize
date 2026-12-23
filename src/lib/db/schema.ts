/**
 * Declarative IndexedDB store and index schema for the Mise cookbook database.
 */

export interface IndexSpec {
  keyPath: string;
  multiEntry?: boolean;
}

export interface StoreSpec {
  keyPath: string;
  indexes: Record<string, IndexSpec>;
}

export const DB_NAME = 'mise-recipes';
export const DB_VERSION = 2;

export const STORES = {
  recipes: 'recipes',
  meals: 'meals',
  sessions: 'sessions',
  images: 'images',
  drafts: 'drafts',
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
      isActive: { keyPath: 'isActive' },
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
};
