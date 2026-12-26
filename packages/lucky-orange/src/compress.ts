const shortest = 4;
const longest = 31;
const farthest = 32_767;
const mostCandidates = 64;
const nearLimit = 128;

const matchLength = (bytes: Uint8Array, from: number, position: number) => {
  let length = 0;
  while (
    length < longest &&
    position + length < bytes.length &&
    bytes[from + length] === bytes[position + length]
  ) {
    length += 1;
  }
  return length;
};
const prefixAt = (bytes: Uint8Array, position: number) =>
  new DataView(bytes.buffer, bytes.byteOffset + position, shortest).getUint32(
    0
  );

/**
 * Write text in the LZ-UTF8 format. A reference to earlier text takes two bytes when it
 * is near and three when it is far. The byte after a UTF-8 lead byte is always 128 or
 * more, so a reader can tell a reference from text.
 */
export const compressBytes = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  const output = new Uint8Array(bytes.length);
  const positions = new Map<number, number[]>();
  let size = 0;
  let position = 0;
  const remember = (index: number) => {
    if (index + shortest > bytes.length) {
      return;
    }
    const prefix = prefixAt(bytes, index);
    const known = positions.get(prefix);
    if (!known) {
      positions.set(prefix, [index]);
      return;
    }
    known.push(index);
    if (known.length > mostCandidates) {
      known.splice(0, mostCandidates / 2);
    }
  };
  const find = () => {
    let best = { distance: 0, length: 0 };
    if (position + shortest > bytes.length) {
      return best;
    }
    const candidates = positions.get(prefixAt(bytes, position)) ?? [];
    for (const from of candidates.toReversed()) {
      const distance = position - from;
      if (distance > farthest || best.length === longest) {
        break;
      }
      const length = matchLength(bytes, from, position);
      if (length > best.length) {
        best = { distance, length };
      }
    }
    return best;
  };
  while (position < bytes.length) {
    const { distance, length } = find();
    if (length === 0) {
      output[size] = bytes[position] ?? 0;
      size += 1;
      remember(position);
      position += 1;
      continue;
    }
    const near = distance < nearLimit;
    const pointer = near
      ? [192 + length, distance]
      : [224 + length, Math.floor(distance / 256), distance % 256];
    output.set(pointer, size);
    size += pointer.length;
    for (const end = position + length; position < end; position += 1) {
      remember(position);
    }
  }
  return output.subarray(0, size);
};

const chunk = 8192;
export interface Compressed {
  c: string;
  d: string;
}
export const compress = (text: string): Compressed => {
  const bytes = compressBytes(text);
  let binary = "";
  for (let start = 0; start < bytes.length; start += chunk) {
    binary += String.fromCodePoint(...bytes.subarray(start, start + chunk));
  }
  return { c: "LZUTF8", d: btoa(binary) };
};
