/**
 * Concise merge-summary and relative sync timestamp formatters for the Sync page.
 */
import type { MergeSummary } from '$lib/types';

export function formatMergeSummary(summary: MergeSummary): string {
  const parts = [
    `${summary.recipesMerged} ${summary.recipesMerged === 1 ? 'recipe' : 'recipes'}`,
    `${summary.mealsMerged} ${summary.mealsMerged === 1 ? 'meal' : 'meals'}`,
    `${summary.imagesMerged} ${summary.imagesMerged === 1 ? 'photo' : 'photos'}`,
  ];
  if (summary.groceryMerged) {
    parts.push('grocery list');
  }
  if ((summary.sessionsMerged ?? 0) > 0) {
    parts.push('cook progress');
  }
  return `${parts.join(' · ')} updated`;
}

export function formatRelativeSyncTime(
  timestamp: number,
  now = Date.now(),
): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
