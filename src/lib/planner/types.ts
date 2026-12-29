/**
 * Pure domain types for the deterministic meal prep planner pipeline.
 */
import type { MealPlanConfig, RecipeRecord, TimeSpan } from '$lib/types';

export type ResourceTag =
  | 'oven'
  | 'broiler'
  | 'stovetop'
  | 'grill'
  | 'slow-cooker'
  | 'pressure-cooker'
  | 'stand-mixer';

export type InactiveKind = 'oven' | 'stovetop' | 'chill' | 'counter' | 'other';

export type MakeAheadSource = 'required' | 'explicit' | 'inferred' | 'none';

export type TaskReasonKind =
  | 'required-wait'
  | 'make-ahead'
  | 'inferred-make-ahead'
  | 'estimated-time'
  | 'oven-shifted'
  | 'oven-shared';

export interface TaskReason {
  kind: TaskReasonKind;
  label: string;
  detail?: string;
}

export interface ConflictNotice {
  kind: 'oven-temp' | 'active-overload';
  label: string;
  detail: string;
  suggestedDayOffset?: number;
  suggestedMinutesBeforeServe?: number;
}

export interface PrepTask {
  id: string;
  entryKey: string;
  recipeId: string;
  recipeName: string;
  groupId: string;
  groupIndex: number;
  scale: number;
  title: string;
  dayOffset: number;
  startMinutesBeforeServe?: number;
  endMinutesBeforeServe?: number;
  startRangeMinBefore?: number;
  startRangeMaxBefore?: number;
  activeMinutes: number;
  inactiveMinutes: number;
  restMinutes: number;
  restMinMinutes: number;
  restMaxMinutes: number;
  inactiveKind: InactiveKind;
  activeSpan?: TimeSpan;
  inactiveSpan?: TimeSpan;
  restSpan?: TimeSpan;
  estimated: boolean;
  ovenTempF?: number;
  resources: ResourceTag[];
  makeAheadSource: MakeAheadSource;
  allowedDayRange: [number, number];
  reasons: TaskReason[];
  conflict?: ConflictNotice;
  order?: number;
  overridden: boolean;
}

export interface PrepWindow {
  id: string;
  label: string;
  startMinutesBeforeServe?: number;
  endMinutesBeforeServe?: number;
  tasks: PrepTask[];
}

export interface PrepDay {
  dayOffset: number;
  label: string;
  relativeLabel: string;
  isoDate?: string;
  totalActiveMinutes: number;
  taskCount: number;
  windows: PrepWindow[];
}

export interface PrepPlan {
  days: PrepDay[];
  totalTasks: number;
  conflictCount: number;
}

export interface PlannerMealItem {
  recipe: RecipeRecord;
  scale: number;
  entryKey?: string;
  displayName?: string;
}

export interface PlannerInput {
  items: PlannerMealItem[];
  serveDate?: string;
  serveTime?: string;
  plan?: MealPlanConfig;
  prerequisitesByTaskId?: Readonly<Record<string, readonly string[]>>;
}

export interface AnalyzedStep {
  id: string;
  entryKey: string;
  recipeId: string;
  recipeName: string;
  groupId: string;
  groupIndex: number;
  groupCount: number;
  scale: number;
  title: string;
  activeMinutes: number;
  inactiveMinutes: number;
  restMinutes: number;
  restMinMinutes: number;
  restMaxMinutes: number;
  inactiveKind: InactiveKind;
  activeSpan?: TimeSpan;
  inactiveSpan?: TimeSpan;
  restSpan?: TimeSpan;
  waitMaxMinutes: number;
  estimated: boolean;
  implicitOvernight: boolean;
  requiredDaysBefore: number;
  maxMakeAheadDays: number;
  makeAheadSource: MakeAheadSource;
  ovenTempF?: number;
  resources: ResourceTag[];
  holdMinutes: number;
  isHotCookStep: boolean;
  hasHeatVerb: boolean;
  isRoomTempOrCold: boolean;
  serveImmediately: boolean;
}

export interface ScheduledStep extends AnalyzedStep {
  dayOffset: number;
  pinnedDay: boolean;
  pinnedTime: boolean;
  allowedDayRange: [number, number];
  startMinutesBeforeServe?: number;
  endMinutesBeforeServe?: number;
  startRangeMinBefore?: number;
  startRangeMaxBefore?: number;
  reasons: TaskReason[];
  conflict?: ConflictNotice;
}
