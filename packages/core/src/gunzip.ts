import { checksum, distances, lengths, literalCode } from "./gzip.js";

class BitReader {
  readonly #bytes: Uint8Array;
  #position: number;
  #pending = 0;
  #count = 0;
  constructor(bytes: Uint8Array, position: number) {
    this.#bytes = bytes;
    this.#position = position;
  }
  read(bits: number) {
    while (this.#count < bits) {
      const byte = this.#bytes[this.#position];
      if (byte === undefined) {
        throw new RangeError("Compressed data ends early");
      }
      this.#pending += byte * 2 ** this.#count;
      this.#position += 1;
      this.#count += 8;
    }
    const value = this.#pending % 2 ** bits;
    this.#pending = Math.floor(this.#pending / 2 ** bits);
    this.#count -= bits;
    return value;
  }
  align() {
    this.read(this.#count % 8);
  }
  /** The next whole byte. Reads never buffer more than they need. */
  get position() {
    return this.#position;
  }
}

/** Assign codes to symbols from their lengths. A key joins the length and the code. */
const codeTable = (sizes: readonly number[]) => {
  const table = new Map<number, number>();
  let code = 0;
  for (let size = 1; size <= 15; size += 1) {
    for (const [symbol, bits] of sizes.entries()) {
      if (bits === size) {
        table.set(size * 65_536 + code, symbol);
        code += 1;
      }
    }
    code *= 2;
  }
  return table;
};
const readSymbol = (
  reader: BitReader,
  table: ReadonlyMap<number, number>
): number => {
  let code = 0;
  for (let size = 1; size <= 15; size += 1) {
    code = code * 2 + reader.read(1);
    const symbol = table.get(size * 65_536 + code);
    if (symbol !== undefined) {
      return symbol;
    }
  }
  throw new RangeError("Invalid code in compressed data");
};

const fixedTables = () => ({
  distance: codeTable(Array.from({ length: 30 }, () => 5)),
  literal: codeTable(
    Array.from({ length: 288 }, (_, symbol) => literalCode(symbol)[1])
  ),
});
const sizeOrder = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];
const repeatedSizes = (
  reader: BitReader,
  symbol: number,
  last: number | undefined
) => {
  if (symbol < 16) {
    return [symbol];
  }
  if (symbol === 16) {
    if (last === undefined) {
      throw new RangeError("Invalid repeat in compressed data");
    }
    return Array.from({ length: 3 + reader.read(2) }, () => last);
  }
  const length = symbol === 17 ? 3 + reader.read(3) : 11 + reader.read(7);
  return Array.from({ length }, () => 0);
};
const dynamicTables = (reader: BitReader) => {
  const literalCount = 257 + reader.read(5);
  const distanceCount = 1 + reader.read(5);
  const orderCount = 4 + reader.read(4);
  const orderSizes = Array.from({ length: 19 }, () => 0);
  for (const symbol of sizeOrder.slice(0, orderCount)) {
    orderSizes[symbol] = reader.read(3);
  }
  const table = codeTable(orderSizes);
  const sizes: number[] = [];
  const total = literalCount + distanceCount;
  while (sizes.length < total) {
    const symbol = readSymbol(reader, table);
    sizes.push(...repeatedSizes(reader, symbol, sizes.at(-1)));
  }
  // A repeat can go on from the literal codes into the distance codes, but not further.
  if (sizes.length > total) {
    throw new RangeError("Invalid repeat in compressed data");
  }
  return {
    distance: codeTable(sizes.slice(literalCount)),
    literal: codeTable(sizes.slice(0, literalCount)),
  };
};

const inflateCodes = (
  reader: BitReader,
  { distance, literal }: ReturnType<typeof fixedTables>,
  output: number[]
) => {
  for (
    let symbol = readSymbol(reader, literal);
    symbol !== 256;
    symbol = readSymbol(reader, literal)
  ) {
    if (symbol < 256) {
      output.push(symbol);
    } else {
      const size = lengths[symbol - 257];
      if (!size) {
        throw new RangeError("Invalid length in compressed data");
      }
      const length = size.base + reader.read(size.bits);
      const offset = distances[readSymbol(reader, distance)];
      const back = (offset?.base ?? 0) + reader.read(offset?.bits ?? 0);
      if (!back || back > output.length) {
        throw new RangeError("Invalid distance in compressed data");
      }
      for (let index = 0; index < length; index += 1) {
        output.push(output[output.length - back] ?? 0);
      }
    }
  }
};
const inflateStored = (reader: BitReader, output: number[]) => {
  reader.align();
  const length = reader.read(16);
  if (length + reader.read(16) !== 65_535) {
    throw new RangeError("Invalid stored block in compressed data");
  }
  for (let index = 0; index < length; index += 1) {
    output.push(reader.read(8));
  }
};

/** Skip the fixed header and the optional members that its flags announce. */
const headerLength = (bytes: Uint8Array) => {
  if (bytes[0] !== 31 || bytes[1] !== 139 || bytes[2] !== 8) {
    throw new RangeError("Not gzip data");
  }
  const flags = bytes[3] ?? 0;
  if (flags >= 32) {
    throw new RangeError("Unknown flags in gzip data");
  }
  const has = (flag: number) => Math.floor(flags / flag) % 2 === 1;
  let position = 10;
  if (has(4)) {
    position += 2 + (bytes[position] ?? 0) + (bytes[position + 1] ?? 0) * 256;
  }
  for (const flag of [8, 16]) {
    if (has(flag)) {
      position = bytes.indexOf(0, position) + 1;
    }
  }
  if (!has(2)) {
    return position;
  }
  const sum = (bytes[position] ?? 0) + (bytes[position + 1] ?? 0) * 256;
  if (sum !== checksum(bytes.subarray(0, position)) % 65_536) {
    throw new RangeError("The gzip header does not match its checksum");
  }
  return position + 2;
};

/** Decompress one gzip member and return the position after its trailer. */
const inflateMember = (bytes: Uint8Array, text: number[][]) => {
  const reader = new BitReader(bytes, headerLength(bytes));
  const output: number[] = [];
  let isLast = false;
  while (!isLast) {
    isLast = reader.read(1) === 1;
    const type = reader.read(2);
    if (type === 0) {
      inflateStored(reader, output);
    } else if (type === 3) {
      throw new RangeError("Invalid block in compressed data");
    } else {
      const tables = type === 1 ? fixedTables() : dynamicTables(reader);
      inflateCodes(reader, tables, output);
    }
  }
  reader.align();
  const sum = reader.read(16) + reader.read(16) * 65_536;
  const size = reader.read(16) + reader.read(16) * 65_536;
  if (sum !== checksum(output) || size !== output.length) {
    throw new RangeError("Compressed data does not match its checksum");
  }
  text.push(output);
  return reader.position;
};

/** Decompress gzip data to text. Invalid data throws a RangeError. */
export const gunzipSync = (bytes: Uint8Array) => {
  const members: number[][] = [];
  let rest = bytes;
  do {
    rest = rest.subarray(inflateMember(rest, members));
    // Like other tools, ignore anything else that follows the data.
  } while (rest[0] === 31 && rest[1] === 139);
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(
    Uint8Array.from(members.flat())
  );
};
