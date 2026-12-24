/**
 * Pure domain types for the deterministic meal prep planner pipeline.
 */
import type { MealPlanConfig, PrepStrategy, RecipeRecord } from '$lib/types';

export type ResourceTag =
  | 'oven'
  | 'broiler'
  | 'stovetop'
  | 'grill'
  | 'slow-cooker'
  | 'pressure-cooker'
  | 'stand-mixer';

export type MakeAheadSource = 'required' | 'explicit' | 'inferred' | 'none';

export type TaskReasonKind =
  | 'required-wait'
  | 'make-ahead'
  | 'inferred-make-ahead'
  | 'estimated-time'
  | 'oven-shifted'
  | 'oven-shared'
  | 'interleaved'
  | 'pinned'
  | 'reheat';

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
  kind: 'step' | 'synthetic';
  recipeId: string;
  recipeName: string;
  groupId: string;
  groupIndex: number;
  scale: number;
  title: string;
  syntheticInstruction?: string;
  dayOffset: number;
  startMinutesBeforeServe?: number;
  endMinutesBeforeServe?: number;
  activeMinutes: number;
  inactiveMinutes: number;
  restMinutes: number;
  estimated: boolean;
  ovenTempF?: number;
  resources: ResourceTag[];
  makeAheadSource: MakeAheadSource;
  allowedDayRange: [number, number];
  reasons: TaskReason[];
  conflict?: ConflictNotice;
  overridden: boolean;
}

export interface PrepWindow {
  id: string;
  label: string;
  sublabel?: string;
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
  strategy: PrepStrategy;
  days: PrepDay[];
  totalTasks: number;
  overrideCount: number;
  dismissedSyntheticIds: string[];
  conflictCount: number;
}

export interface PlannerMealItem {
  recipe: RecipeRecord;
  scale: number;
}

export interface PlannerInput {
  items: PlannerMealItem[];
  serveDate?: string;
  serveTime?: string;
  plan?: MealPlanConfig;
}

export interface AnalyzedStep {
  id: string;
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
  reasons: TaskReason[];
  conflict?: ConflictNotice;
}
