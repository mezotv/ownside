import type { Value } from "@ownside/core/values";

interface Branch {
  /** Where the sequence that ends in this branch first occurred. */
  position: number;
  next: Map<string, Branch>;
}

const maximumBranches = 10_000;

/**
 * Shorten a stream of tokens. A sequence that occurred before becomes its position, or a
 * position and a length. Positions count the tokens of the whole recording.
 */
export class TokenEncoder {
  readonly #sequences = new Map<string, Branch>();
  #branches = 1;
  #position = 0;

  encode(tokens: readonly string[]): Value[] {
    const encoded: Value[] = [];
    let index = 0;
    while (index < tokens.length) {
      const length = this.#encodeSequence(tokens, index, encoded);
      index += length;
    }
    this.#position += tokens.length;
    return encoded;
  }

  #encodeSequence(tokens: readonly string[], start: number, encoded: Value[]) {
    const first = tokens[start] ?? "";
    const position = this.#position + start;
    let branch = this.#sequences.get(first);
    let length = 1;
    for (;;) {
      const following = tokens[start + length];
      const longer =
        following === undefined ? undefined : branch?.next.get(following);
      if (!longer) {
        break;
      }
      branch = longer;
      length += 1;
    }
    if (branch) {
      encoded.push(length > 1 ? [branch.position, length] : branch.position);
    } else {
      encoded.push(first);
    }
    const following = tokens[start + length];
    if (following !== undefined) {
      this.#learn(branch, first, following, position);
    }
    return length;
  }

  /** Every new sequence is one token longer than a known one. */
  #learn(
    known: Branch | undefined,
    first: string,
    following: string,
    position: number
  ) {
    let branch = known;
    if (!branch && this.#branches < maximumBranches) {
      branch = { next: new Map(), position };
      this.#sequences.set(first, branch);
      this.#branches += 1;
    }
    if (branch && this.#branches < maximumBranches) {
      branch.next.set(following, { next: new Map(), position });
      this.#branches += 1;
    }
  }
}
