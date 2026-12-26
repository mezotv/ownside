/**
 * Synchronous gzip for work that cannot wait for CompressionStream, such as requests
 * that start while the page unloads and values in cookies. The output of `gzipSync`
 * has one block of fixed Huffman codes. Use `gunzipSync` to read it.
 */
const window = 32_768;
const shortest = 3;
const longest = 258;
const attempts = 32;

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    const half = Math.floor(value / 2);
    // oxlint-disable-next-line no-bitwise -- CRC-32 is defined with exclusive or.
    value = value % 2 ? (half ^ 0xed_b8_83_20) >>> 0 : half;
  }
  return value;
});
export const checksum = (bytes: Iterable<number>) => {
  let value = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    // oxlint-disable-next-line no-bitwise -- CRC-32 is defined with exclusive or.
    value = (crcTable[(value ^ byte) & 255] ?? 0) ^ (value >>> 8);
  }
  // oxlint-disable-next-line no-bitwise -- CRC-32 is defined with exclusive or.
  return (value ^ 0xff_ff_ff_ff) >>> 0;
};

interface Step {
  base: number;
  bits: number;
}
/** Build the base value and the extra bits for each length or distance code. */
const steps = (first: number, count: number, group: number) => {
  const result: Step[] = [];
  let base = first;
  for (let code = 0; code < count; code += 1) {
    const bits = Math.max(0, Math.floor(code / group) - 1);
    result.push({ base, bits });
    base += 2 ** bits;
  }
  return result;
};
export const lengths = [...steps(shortest, 28, 4), { base: longest, bits: 0 }];
export const distances = steps(1, 30, 2);
const locate = (table: readonly Step[], value: number) =>
  table.findLastIndex(({ base }) => base <= value);

const reverse = (code: number, bits: number) => {
  let rest = code;
  let result = 0;
  for (let bit = 0; bit < bits; bit += 1) {
    result = result * 2 + (rest % 2);
    rest = Math.floor(rest / 2);
  }
  return result;
};
export const literalCode = (symbol: number): [code: number, bits: number] => {
  if (symbol < 144) {
    return [48 + symbol, 8];
  }
  if (symbol < 256) {
    return [400 + symbol - 144, 9];
  }
  return symbol < 280 ? [symbol - 256, 7] : [192 + symbol - 280, 8];
};
const literals = Array.from({ length: 286 }, (_, symbol): [number, number] => {
  const [code, bits] = literalCode(symbol);
  return [reverse(code, bits), bits];
});
const distanceCodes = distances.map((_, code) => reverse(code, 5));

class BitWriter {
  readonly bytes: number[] = [];
  #pending = 0;
  #count = 0;
  write(value: number, bits: number) {
    this.#pending += value * 2 ** this.#count;
    this.#count += bits;
    while (this.#count >= 8) {
      this.bytes.push(this.#pending % 256);
      this.#pending = Math.floor(this.#pending / 256);
      this.#count -= 8;
    }
  }
  symbol(symbol: number) {
    const [code, bits] = literals[symbol] ?? [0, 7];
    this.write(code, bits);
  }
  match(length: number, distance: number) {
    const size = locate(lengths, length);
    const { base = 0, bits = 0 } = lengths[size] ?? {};
    this.symbol(257 + size);
    this.write(length - base, bits);
    const offset = locate(distances, distance);
    const { base: start = 0, bits: extra = 0 } = distances[offset] ?? {};
    this.write(distanceCodes[offset] ?? 0, 5);
    this.write(distance - start, extra);
  }
  finish() {
    if (this.#count > 0) {
      this.write(0, 8 - this.#count);
    }
  }
}

const matchLength = (bytes: Uint8Array, first: number, second: number) => {
  const limit = Math.min(longest, bytes.length - second);
  let length = 0;
  while (length < limit && bytes[first + length] === bytes[second + length]) {
    length += 1;
  }
  return length;
};

const deflate = (bytes: Uint8Array, writer: BitWriter) => {
  const latest = new Map<number, number>();
  const previous = new Int32Array(bytes.length);
  const remember = (at: number) => {
    const key =
      (bytes[at] ?? 0) * 65_536 +
      (bytes[at + 1] ?? 0) * 256 +
      (bytes[at + 2] ?? 0);
    const found = latest.get(key) ?? -1;
    previous[at] = found;
    latest.set(key, at);
    return found;
  };
  let position = 0;
  while (position < bytes.length) {
    let candidate = remember(position);
    let best = 0;
    let from = 0;
    for (
      let attempt = 0;
      attempt < attempts && candidate >= 0 && position - candidate <= window;
      attempt += 1
    ) {
      const length = matchLength(bytes, candidate, position);
      if (length > best) {
        best = length;
        from = candidate;
      }
      candidate = previous[candidate] ?? -1;
    }
    if (best >= shortest) {
      writer.match(best, position - from);
      for (let skipped = 1; skipped < best; skipped += 1) {
        remember(position + skipped);
      }
      position += best;
    } else {
      writer.symbol(bytes[position] ?? 0);
      position += 1;
    }
  }
};

export const gzipSync = (text: string): Uint8Array<ArrayBuffer> => {
  const bytes = new TextEncoder().encode(text);
  const writer = new BitWriter();
  // One final block that uses the fixed codes.
  writer.write(3, 3);
  deflate(bytes, writer);
  writer.symbol(256);
  writer.finish();
  const result = new Uint8Array(writer.bytes.length + 18);
  result.set([31, 139, 8, 0, 0, 0, 0, 0, 0, 3]);
  result.set(writer.bytes, 10);
  const tail = new DataView(result.buffer, writer.bytes.length + 10);
  tail.setUint32(0, checksum(bytes), true);
  tail.setUint32(4, bytes.length, true);
  return result;
};
