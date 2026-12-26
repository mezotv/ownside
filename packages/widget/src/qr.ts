/** Error correction bytes in each block, by version, for level M. */
const checkBytes = [
  10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26,
  26,
];
/** Error correction blocks, by version, for level M. */
const blockCounts = [
  1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
];
const versionLimit = checkBytes.length;
const levelBits = 0;

// oxlint-disable-next-line no-bitwise -- QR symbols are defined with exclusive or.
const xor = (left: number, right: number) => left ^ right;
const bitOf = (value: number, position: number) =>
  Math.floor(value / 2 ** position) % 2;

const rawBytes = (version: number) => {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const marks = Math.floor(version / 7) + 2;
    bits -= (25 * marks - 10) * marks - 55;
    if (version >= 7) {
      bits -= 36;
    }
  }
  return Math.floor(bits / 8);
};
const at = (list: readonly number[], index: number) => list[index] ?? 0;
const dataBytes = (version: number) =>
  rawBytes(version) -
  at(checkBytes, version - 1) * at(blockCounts, version - 1);
const lengthBits = (version: number) => (version < 10 ? 8 : 16);

/** Multiply in the field that Reed-Solomon codes of QR symbols use. */
const multiply = (left: number, right: number) => {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    product = xor(product * 2, bitOf(product, 7) * 0x1_1d);
    product = xor(product, bitOf(right, bit) * left);
  }
  return product;
};
const generatorOf = (degree: number) => {
  const result = [...Array.from({ length: degree - 1 }, () => 0), 1];
  let root = 1;
  for (let step = 0; step < degree; step += 1) {
    for (let index = 0; index < degree; index += 1) {
      result[index] = xor(
        multiply(at(result, index), root),
        at(result, index + 1)
      );
    }
    root = multiply(root, 2);
  }
  return result;
};
const checksOf = (data: readonly number[], generator: readonly number[]) => {
  let rest = generator.map(() => 0);
  for (const byte of data) {
    const factor = xor(byte, at(rest, 0));
    rest = [...rest.slice(1), 0].map((value, index) =>
      xor(value, multiply(at(generator, index), factor))
    );
  }
  return rest;
};

/** The text as bytes with their mode, length and padding. */
const packText = (bytes: Uint8Array, version: number) => {
  const bits: number[] = [];
  const add = (value: number, count: number) => {
    for (let bit = count - 1; bit >= 0; bit -= 1) {
      bits.push(bitOf(value, bit));
    }
  };
  const capacity = dataBytes(version) * 8;
  add(4, 4);
  add(bytes.length, lengthBits(version));
  for (const byte of bytes) {
    add(byte, 8);
  }
  add(0, Math.min(4, capacity - bits.length));
  add(0, (8 - (bits.length % 8)) % 8);
  for (let step = 0; bits.length < capacity; step += 1) {
    add(step % 2 ? 0x11 : 0xec, 8);
  }
  const result: number[] = [];
  for (let index = 0; index < bits.length; index += 8) {
    result.push(Number.parseInt(bits.slice(index, index + 8).join(""), 2));
  }
  return result;
};
/** Split into blocks, add their checks and mix them. */
const mixBlocks = (data: readonly number[], version: number) => {
  const count = at(blockCounts, version - 1);
  const checkLength = at(checkBytes, version - 1);
  const raw = rawBytes(version);
  const short = count - (raw % count);
  const shortLength = Math.floor(raw / count) - checkLength;
  const generator = generatorOf(checkLength);
  let start = 0;
  const blocks = Array.from({ length: count }, (_, index) => {
    const end = start + shortLength + (index < short ? 0 : 1);
    const part = data.slice(start, end);
    start = end;
    return { checks: checksOf(part, generator), part };
  });
  const result: number[] = [];
  for (let index = 0; index <= shortLength; index += 1) {
    for (const { part } of blocks) {
      if (index < part.length) {
        result.push(at(part, index));
      }
    }
  }
  for (let index = 0; index < checkLength; index += 1) {
    for (const { checks } of blocks) {
      result.push(at(checks, index));
    }
  }
  return result;
};

const markPositions = (version: number) => {
  if (version === 1) {
    return [];
  }
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = Math.ceil((size - 13) / (count * 2 - 2)) * 2;
  const rest = Array.from(
    { length: count - 1 },
    (_, index) => size - 7 - index * step
  );
  return [6, ...rest.toReversed()];
};
/** Append the remainder that protects the format and version bits. */
const protect = (value: number, divisor: number, length: number) => {
  let rest = value;
  const top = Math.floor(Math.log2(divisor)) - 1;
  for (let step = 0; step < length; step += 1) {
    rest = xor(rest * 2, bitOf(rest, top) * divisor);
  }
  return value * 2 ** length + rest;
};
const masks: readonly ((column: number, row: number) => number)[] = [
  (column, row) => (column + row) % 2,
  (_, row) => row % 2,
  (column) => column % 3,
  (column, row) => (column + row) % 3,
  (column, row) => (Math.floor(column / 3) + Math.floor(row / 2)) % 2,
  (column, row) => ((column * row) % 2) + ((column * row) % 3),
  (column, row) => (((column * row) % 2) + ((column * row) % 3)) % 2,
  (column, row) => (((column + row) % 2) + ((column * row) % 3)) % 2,
];

type Grid = boolean[][];
const createGrid = (size: number): Grid =>
  Array.from({ length: size }, () => Array.from({ length: size }, () => false));

const drawPatterns = (version: number) => {
  const size = version * 4 + 17;
  const dark = createGrid(size);
  const fixed = createGrid(size);
  const set = (column: number, row: number, value: boolean) => {
    const line = dark[row];
    const reserved = fixed[row];
    if (line && reserved && column >= 0 && column < size) {
      line[column] = value;
      reserved[column] = true;
    }
  };
  for (let index = 0; index < size; index += 1) {
    set(6, index, index % 2 === 0);
    set(index, 6, index % 2 === 0);
  }
  for (const [middleColumn, middleRow] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let down = -4; down <= 4; down += 1) {
      for (let across = -4; across <= 4; across += 1) {
        const ring = Math.max(Math.abs(across), Math.abs(down));
        set(middleColumn + across, middleRow + down, ring !== 2 && ring !== 4);
      }
    }
  }
  const positions = markPositions(version);
  const last = positions.length - 1;
  for (const [rowIndex, middleRow] of positions.entries()) {
    for (const [columnIndex, middleColumn] of positions.entries()) {
      const corner =
        (rowIndex === 0 && (columnIndex === 0 || columnIndex === last)) ||
        (rowIndex === last && columnIndex === 0);
      if (corner) {
        continue;
      }
      for (let step = 0; step < 25; step += 1) {
        const across = (step % 5) - 2;
        const down = Math.floor(step / 5) - 2;
        const ring = Math.max(Math.abs(across), Math.abs(down));
        set(middleColumn + across, middleRow + down, ring !== 1);
      }
    }
  }
  if (version >= 7) {
    const bits = protect(version, 0x1f_25, 12);
    for (let index = 0; index < 18; index += 1) {
      const value = bitOf(bits, index) === 1;
      const far = size - 11 + (index % 3);
      const near = Math.floor(index / 3);
      set(far, near, value);
      set(near, far, value);
    }
  }
  return { dark, fixed, set, size };
};
const drawFormat = (
  { set, size }: ReturnType<typeof drawPatterns>,
  mask: number
) => {
  const bits = xor(protect(levelBits * 8 + mask, 0x5_37, 10), 0x54_12);
  for (let index = 0; index < 15; index += 1) {
    const value = bitOf(bits, index) === 1;
    const skip = index > 5 ? 1 : 0;
    if (index < 8) {
      set(8, index + skip, value);
      set(size - 1 - index, 8, value);
    } else {
      set(index === 8 ? 7 : 14 - index, 8, value);
      set(8, size - 15 + index, value);
    }
  }
  set(8, size - 8, true);
};

/** Count the features that make a symbol hard to read. */
const penaltyOf = (dark: Grid) => {
  const { length: size } = dark;
  const lines = [
    ...dark,
    ...dark.map((_, column) => dark.map((row) => row[column] ?? false)),
  ];
  let score = 0;
  for (const line of lines) {
    const text = line.map(Number).join("");
    for (const run of text.match(/0{5,}|1{5,}/gu) ?? []) {
      score += run.length - 2;
    }
    const padded = `0000${text}0000`;
    score +=
      (padded.match(/(?=10111010000)|(?=00001011101)/gu)?.length ?? 0) * 40;
  }
  let count = 0;
  for (const [row, line] of dark.entries()) {
    for (const [column, value] of line.entries()) {
      count += Number(value);
      const next = dark[row + 1];
      if (
        next &&
        column + 1 < size &&
        line[column + 1] === value &&
        next[column] === value &&
        next[column + 1] === value
      ) {
        score += 3;
      }
    }
  }
  const share = Math.abs(count * 20 - size * size * 10) / (size * size);
  return score + Math.max(0, Math.ceil(share) - 1) * 10;
};

const drawSymbol = (
  codes: readonly number[],
  version: number,
  mask: number
) => {
  const symbol = drawPatterns(version);
  drawFormat(symbol, mask);
  const { dark, fixed, size } = symbol;
  const flips = masks[mask];
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    const edge = right <= 6 ? right - 1 : right;
    const upward = bitOf(edge + 1, 1) === 0;
    for (let step = 0; step < size * 2; step += 1) {
      const line = Math.floor(step / 2);
      const row = upward ? size - 1 - line : line;
      const column = edge - (step % 2);
      const cells = dark[row];
      if (cells && !fixed[row]?.[column]) {
        const bit = bitOf(at(codes, Math.floor(index / 8)), 7 - (index % 8));
        index += 1;
        cells[column] = (bit === 1) !== (flips?.(column, row) === 0);
      }
    }
  }
  return dark;
};

/** Encode a text of up to 666 bytes as the rows of a QR symbol. True is dark. */
export const qrMatrix = (text: string): readonly (readonly boolean[])[] => {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (
    version <= versionLimit &&
    bytes.length * 8 + 4 + lengthBits(version) > dataBytes(version) * 8
  ) {
    version += 1;
  }
  if (version > versionLimit) {
    throw new RangeError("The text is too long for a QR symbol");
  }
  const codes = mixBlocks(packText(bytes, version), version);
  const [best] = masks
    .map((_, mask) => {
      const dark = drawSymbol(codes, version, mask);
      return { dark, penalty: penaltyOf(dark) };
    })
    .toSorted((left, right) => left.penalty - right.penalty);
  return best?.dark ?? [];
};

const vectorSpace = "http://www.w3.org/2000/svg";
/** Draw a text as a QR symbol with the quiet border that readers need. */
export const drawQr = (text: string, label: string) => {
  const rows = qrMatrix(text);
  const size = rows.length + 8;
  const picture = document.createElementNS(vectorSpace, "svg");
  picture.setAttribute("viewBox", `0 0 ${size} ${size}`);
  picture.setAttribute("role", "img");
  picture.setAttribute("aria-label", label);
  picture.setAttribute("shape-rendering", "crispEdges");
  const ground = document.createElementNS(vectorSpace, "path");
  ground.setAttribute("fill", "#fff");
  ground.setAttribute("d", `M0 0h${size}v${size}H0z`);
  const cells = document.createElementNS(vectorSpace, "path");
  cells.setAttribute("fill", "#000");
  cells.setAttribute(
    "d",
    rows
      .flatMap((row, line) =>
        row.flatMap((dark, column) =>
          dark ? [`M${column + 4} ${line + 4}h1v1h-1z`] : []
        )
      )
      .join("")
  );
  picture.append(ground, cells);
  return picture;
};
