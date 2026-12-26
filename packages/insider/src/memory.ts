import type { Fields } from "@ownside/core/values";

export interface Failure {
  count: number;
  message: string;
  type: string;
}
/** What the tag remembers while the page is open, also when it starts again. */
export interface Memory {
  additionalAttributes: Fields | undefined;
  boots: { count: number; second: number };
  /** Campaigns that already logged an impression on this page. */
  displayed: Set<string>;
  failures: { list: Map<string, Failure>; overflow: number };
  hits: number;
  /** Campaigns that already logged a click on this page. */
  joined: Set<string>;
  leadId: string | null;
  /** Campaigns whose own code already ran. */
  started: Set<string>;
  /** The templates that Insider's service returned, by campaign. */
  templates: Map<string, Fields>;
  timestamps: Map<string, number>;
  /** The IDs of the latest searches, which later clicks refer to. */
  traces: Map<string, string>;
}
export const createMemory = (): Memory => ({
  additionalAttributes: undefined,
  boots: { count: 0, second: 0 },
  displayed: new Set(),
  failures: { list: new Map(), overflow: 0 },
  hits: 0,
  joined: new Set(),
  leadId: null,
  started: new Set(),
  templates: new Map(),
  timestamps: new Map(),
  traces: new Map(),
});
