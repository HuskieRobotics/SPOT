/**
 * SPOT configuration schema v2 — TypeScript types.
 *
 * These mirror the JSON Schemas in src/config/schema/*.schema.json. The JSON files are the
 * source of truth for validation and editor autocomplete; keep both in sync.
 * Design notes: docs/spec/20-config-schema-v2.md.
 */

// ---------------------------------------------------------------------------- match-scouting

export type ButtonType = "action" | "undo" | "none" | "match-control" | "label";

/** Row-start, column-start, row-end, column-end (CSS grid-area lines, 1-based). */
export type GridArea = [number, number, number, number];

export type Executable =
  | { type: "layer"; to: string }
  | {
      type: "conditionalLayer";
      to: string;
      always: string[];
      conditional: Record<string, Record<string, string[]>>;
    }
  | { type: "setVariable"; name: string; value: string | number | boolean }
  | { type: "position"; lockMs?: number }
  | { type: "constantPosition"; position: { x: number; y: number } }
  | { type: "exclusiveHighlight"; group: string }
  | { type: "clearHighlight" }
  | { type: "hide" }
  | { type: "multiplier"; count: number }
  /**
   * An extension executable (ADR 0005, #362): its other fields are its options, checked against
   * the extension's own schema (src/scouting/extensions).
   */
  | { type: string; [option: string]: unknown };

export interface Button {
  id: string;
  label?: string;
  type: ButtonType;
  gridArea: GridArea;
  /** Background color (CSS color). */
  color?: string;
  textColor?: string;
  /** Original v1 `class` string, kept for reference by the converter. */
  legacyClass?: string;
  executables: Executable[];
}

export interface Layer {
  id: string;
  name?: string;
  buttons: Button[];
}

/**
 * A period of the match selected by the clock: auto, teleop, endgame. The clock counts down, so
 * a phase begins when the time remaining reaches its `startMs`, and the active phase is the most
 * recent one to have begun. Phases are the unit analysis filters on, which is why endgame is a
 * phase and not a flag inside teleop.
 */
export interface Phase {
  id: string;
  label: string;
  /** Match time remaining (ms) at which this phase begins. */
  startMs: number;
  /** Layer shown when the phase begins; omit to keep the current layer. */
  layer?: string;
  /** Prefix prepended to action ids recorded during this phase ("" for none). */
  prefix: string;
  /** Hold the match clock this long when the phase begins (field-timer pause, BL-298). */
  pauseMs?: number;
  /** Sub-periods inside this phase (a transition period, then repeating shifts). */
  segments?: Segment[];
  /**
   * A segment kind the whole phase counts as in analysis (2026: auto is "active"), resolved by
   * the kinds filter and `by: "kind"`, never recorded on actions (#326).
   */
  kind?: string;
  variables?: Record<string, string | number | boolean>;
  always?: string[];
  conditional?: Record<string, Record<string, string[]>>;
}

/** A scouter-selected variant of a segment, chosen by pressing `toggleButton`. */
export interface SegmentKind {
  id: string;
  label?: string;
  /** Prefix for ids recorded in this kind; the repeat index is appended. */
  prefix: string;
  toggleButton: string;
}

/**
 * A sub-period of a phase. The active segment is the most recent one to have begun within the
 * current phase, by the same countdown rule as phases.
 *
 * Prefix precedence for a recorded action id: the selected kind's prefix plus the repeat index,
 * else the segment `prefix`, else the phase `prefix`.
 */
export interface Segment {
  id: string;
  label?: string;
  /** Match time remaining (ms) at which this segment begins. */
  startMs: number;
  /** Layer shown when the segment begins; omit to keep the current layer. */
  layer?: string;
  /** Prefix used when the segment has no kinds, or while no kind is selected. */
  prefix?: string;
  /** The segment repeats; the 1-based index is appended to the prefix. */
  repeat?: { intervalMs: number; count: number };
  kinds?: SegmentKind[];
  /**
   * The selected kind moves to the next one at each repeat boundary of the field clock; the
   * scouter picks it once, and another toggle press changes it from then on (#326).
   */
  alternate?: boolean;
  /** For a segment without kinds: a kind it counts as in analysis (2026: the transition). */
  kind?: string;
}

export interface Lock {
  id: string;
  triggerButtons: string[];
  /** Lock stays engaged until this phase begins. */
  untilPhase: string;
  exemptTypes: ButtonType[];
  message: string;
}

export interface MatchScoutingConfig {
  $schema?: string;
  version: 2;
  timing: {
    totalMs: number;
    /** Clock-driven periods, highest `startMs` first. */
    phases: Phase[];
  };
  variables: Record<string, string | number | boolean>;
  rules: {
    undo: { minQueueLength: number };
    positionLockMs: number;
    buttonLocks: Lock[];
    allianceRelativeButtons: { own: string; opposing: string }[];
    fieldMap: { image: string };
  };
  layout: {
    rows: number;
    columns: number;
    initialLayer: string;
    layers: Layer[];
  };
  /** Ids that can appear in data but are not derivable from prefixes × buttons. */
  extraActionIds: string[];
}

// ---------------------------------------------------------------------------- analysis-pipeline

export interface PipelineEntry {
  type: "tmp" | "team";
  name: string;
  outputPath: string;
  options?: Record<string, unknown>;
  comment?: string;
}

export interface AnalysisPipelineConfig {
  $schema?: string;
  version: 2;
  enrichment: {
    tba: {
      /**
       * Breakdown keys starting with a prefix and ending with the robot's slot become actions in
       * that prefix's phase (decided 2026-11-20, #315).
       */
      scoreBreakdown: {
        enabled: boolean;
        prefixes: { prefix: string; phase: string }[];
        /** Ids that start at 0 in `countActions(all)`, besides those TBA reports at the event. */
        knownIds?: string[];
      };
      componentOprs: string[];
    };
  };
  pipeline: PipelineEntry[];
}

// ---------------------------------------------------------------------------- analysis-modules

export interface ModuleEntry {
  view: "team" | "match";
  module: string;
  position?: "main" | "side";
  name: string;
  separate?: boolean;
  wholeMatch?: boolean;
  options: Record<string, unknown>;
}

export interface RatingBand {
  id: string;
  label: string;
  /** "exact" | "min" | "range" | "negative" */
  kind: "exact" | "min" | "range" | "negative";
  value?: number;
  min?: number;
  max?: number;
  /** A band on the rating scale (Filter Teams, AN-21): see `src/analysis/filter-teams.ts`. */
  rating?: boolean;
}

export interface AnalysisModulesConfig {
  $schema?: string;
  version: 2;
  /** Turns on Simulate Match (docs/spec/08 AN-23, #389). Off when left out. */
  simulateMatch?: boolean;
  /** Turns on the Auto Pick List (AN-24, #389). Off when left out. */
  autoPickList?: boolean;
  modules: ModuleEntry[];
  filterTeams: { ratingBands: RatingBand[] };
}
