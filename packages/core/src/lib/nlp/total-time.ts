/**
 * Smart human-readable total time summary for recipes, distinguishing same-day
 * totals from multi-day schedules (e.g. "2 hr 30 min over 2–4 days").
 */
import type { RecipeGroup, TimeSpan } from '$lib/types';
import { addTimeSpans, formatTimeSpan } from './times';

const MINUTES_PER_DAY = 1440;
const LONG_WAIT_THRESHOLD = 720;

function daysFor(minutes: number): number {
  if (minutes < MINUTES_PER_DAY) return 1;
  return Math.max(2, Math.round(minutes / MINUTES_PER_DAY));
}

/**
 * Format a smart total time across all recipe groups:
 * - Same-day (< 24 hr): combined duration (e.g. "1 hr 29 min–1 hr 39 min").
 * - Multi-day (>= 24 hr) with hands-on/same-day kitchen time:
 *   "{kitchen time} over {Y} days" or "{kitchen time} over {Y1}–{Y2} days".
 * - Pure multi-day wait (no shorter kitchen time): formatted total span (e.g. "2 days–4 days").
 */
export function formatTotalTime(groups: RecipeGroup[]): string | undefined {
  let total: TimeSpan | undefined;
  let kitchen: TimeSpan | undefined;
  let hasLongWait = false;

  for (const g of groups) {
    const { active, inactive, rest } = g.times;
    if (active) {
      total = addTimeSpans(total, active);
      kitchen = addTimeSpans(kitchen, active);
    }
    for (const wait of [inactive, rest]) {
      if (!wait) continue;
      total = addTimeSpans(total, wait);
      const waitMax = wait.maxMinutes ?? wait.minMinutes;
      if (waitMax >= LONG_WAIT_THRESHOLD) {
        hasLongWait = true;
      } else {
        kitchen = addTimeSpans(kitchen, wait);
      }
    }
  }

  if (!total) return undefined;

  const totalMax = total.maxMinutes ?? total.minMinutes;
  if (totalMax < MINUTES_PER_DAY) {
    return formatTimeSpan(total);
  }

  const kitchenMax = kitchen ? (kitchen.maxMinutes ?? kitchen.minMinutes) : 0;
  if (!kitchen || !hasLongWait || kitchenMax >= MINUTES_PER_DAY) {
    return formatTimeSpan(total);
  }

  const minDays = daysFor(total.minMinutes);
  const maxDays = daysFor(totalMax);
  const daysLabel =
    minDays === maxDays ? `${minDays} days` : `${minDays}–${maxDays} days`;

  return `${formatTimeSpan(kitchen)} over ${daysLabel}`;
}
