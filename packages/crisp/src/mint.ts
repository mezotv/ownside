import { sha256Hex } from "@ownside/core/digests";
import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

export interface Mint {
  proof: string;
  duration: number;
}

const leadingZeros = (hex: string) => {
  let bits = 0;
  for (const digit of hex) {
    const value = Number.parseInt(digit, 16);
    if (value) {
      return bits + Math.clz32(value) - 28;
    }
    bits += 4;
  }
  return bits;
};
const counterText = (counter: number) => {
  let rest = counter;
  let bytes = "";
  do {
    bytes = String.fromCodePoint(rest % 256) + bytes;
    rest = Math.floor(rest / 256);
  } while (rest);
  return btoa(bytes);
};
const pause = () => {
  const { promise, resolve } = Promise.withResolvers<null>();
  setTimeout(() => resolve(null), 0);
  return promise;
};

/**
 * Solve the proof of work that Crisp asks for before a visitor may send. The
 * work runs in short slices so that the page stays responsive.
 */
export const solveMint = async (
  value: Value,
  signal: AbortSignal
): Promise<Mint | undefined> => {
  const vector = fieldsOf(value);
  const problems = fieldsOf(vector.problems);
  const required = numberOf(problems.required) ?? 0;
  const total = numberOf(problems.total) ?? 0;
  const difficulty = numberOf(vector.difficulty) ?? 0;
  if (
    vector.algorithm !== "SHA-256" ||
    required < 1 ||
    required > total ||
    difficulty > 32
  ) {
    return;
  }
  const prefix = [
    `H${required}`,
    difficulty,
    numberOf(vector.expires_at) ?? 0,
    textOf(vector.subject) ?? "",
    textOf(vector.nonce) ?? "",
    "SHA-256",
  ].join(":");
  const started = Date.now();
  const solved = new Map<number, string>();
  let slice = started;
  for (let counter = 0; solved.size < required; counter += 1) {
    const text = counterText(counter);
    for (let problem = 1; problem <= total; problem += 1) {
      if (
        solved.size < required &&
        !solved.has(problem) &&
        leadingZeros(sha256Hex(`${prefix}:${problem}:${text}`)) >= difficulty
      ) {
        solved.set(problem, text);
      }
    }
    if (Date.now() - slice > 12) {
      // oxlint-disable-next-line no-await-in-loop -- Each slice must yield before the next.
      await pause();
      if (signal.aborted) {
        return;
      }
      slice = Date.now();
    }
  }
  const answers = [...solved].toSorted(([left], [right]) => left - right);
  return {
    duration: Date.now() - started,
    proof: `${prefix}:${answers.map(([problem, text]) => `${problem}>${text}`).join(",")}`,
  };
};
