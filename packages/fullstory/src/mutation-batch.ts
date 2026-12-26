import type { NodeRecord } from "./nodes.js";

/** The changes of one batch, gathered before they are written. */
export class MutationBatch {
  /** Their values are read when they are written, after the rules of the whole batch are known. */
  readonly attributes = new Map<string, [record: NodeRecord, name: string]>();
  /** Elements whose children changed. */
  readonly parents = new Set<NodeRecord>();
  /** Elements that are recorded again, for example because other rules apply. */
  readonly refresh = new Set<Node>();
  readonly texts = new Set<NodeRecord>();
  readonly touched = new Set<Node>();
  removed: number[] = [];
}
