import type { Context } from "./context.js";
import { isMaskedText, mask } from "./masking.js";
import { isBox } from "./nodes.js";
import type { NodeRecord, Tree } from "./tree.js";

type Token = number | string;

/** Attributes that hold words for the visitor. */
const labels = new Set([
  "aria-braillelabel",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "label",
  "summary",
]);

const boxOf = (tree: Tree, id: number) => {
  const node = tree.node(id);
  if (!node || !isBox(node)) {
    return;
  }
  const [width, height] = [node.offsetWidth, node.offsetHeight].map((size) =>
    Math.floor(100 * size).toString(36)
  );
  return `#${width}.${height}`;
};

const encodeAttribute = (
  { data: { tag }, privacy }: NodeRecord,
  name: string,
  value: string
) => {
  if (name === "href" && tag === "LINK") {
    return `${name}=${value}`;
  }
  const kind = name.startsWith("data-") ? "data-" : name;
  return `${name}=${mask(value, labels.has(name) ? "*T" : kind, privacy)}`;
};

export const encodeNode = (tree: Tree, record: NodeRecord): Token[] => {
  const { active, data, id, parent, previous, privacy, sized } = record;
  const masked = isMaskedText(data.tag, privacy);
  const tokens: Token[] = [masked ? -id : id];
  if (parent && active) {
    tokens.push(parent);
    if (previous) {
      tokens.push(previous);
    }
  }
  tokens.push(data.tag);
  const box = sized ? boxOf(tree, id) : undefined;
  if (box) {
    tokens.push(box);
  }
  if (active) {
    for (const [name, value] of Object.entries(data.attributes ?? {})) {
      if (value !== undefined) {
        tokens.push(encodeAttribute(record, name, value));
      }
    }
    if (data.value !== undefined) {
      tokens.push(mask(data.value, data.tag, privacy, masked));
    }
  }
  return tokens;
};

/** The time and kind come before the tokens, and positions count them. */
const headLength = 2;

/** Replace repeated text by its position. Neighboring references share one list. */
export const compactTokens = (tokens: readonly Token[]) => {
  const result: (Token | number[])[] = [];
  const positions = new Map<Token, number>();
  let references: number[] | undefined;
  for (const token of tokens) {
    const text = token === String(token);
    const position = text ? positions.get(token) : undefined;
    if (position === undefined) {
      references = undefined;
      if (text) {
        positions.set(token, headLength + result.length);
      }
      result.push(token);
    } else if (references) {
      references.push(position);
    } else {
      references = [position];
      result.push(references);
    }
  }
  return result;
};

/** Report a checksum of a watched value, so a project can detect tampering. */
export const createChecksums = (
  { clock, emit, settings }: Context,
  kind: number,
  hash: (text: string, bits: number) => string
) => {
  const seen = new Set<string>();
  return (rule: number | undefined, id: number, value: string | undefined) => {
    if (!settings.fraud || rule === undefined || !value || value.length < 5) {
      return;
    }
    const checksum = hash(value, 28);
    if (!seen.has(checksum)) {
      seen.add(checksum);
      emit([clock(), kind, rule, id, checksum], false);
    }
  };
};
export type Checksums = ReturnType<typeof createChecksums>;
