import { md5Bytes } from "@ownside/core/digests";

/**
 * AES-256 in CBC mode with a key derived from a passphrase, in the text format
 * of OpenSSL. Several analytics SDKs stored identifiers this way. The
 * passphrase is public, so this hides values but does not protect them.
 */
// oxlint-disable-next-line no-bitwise -- AES is defined on bits.
const xor = (left: number, right: number) => left ^ right;
const double = (value: number) =>
  value < 128 ? value * 2 : xor(value * 2, 0x1_1b);
const multiply = (left: number, right: number) => {
  let result = 0;
  let factor = left;
  for (let rest = right; rest > 0; rest = Math.floor(rest / 2)) {
    if (rest % 2) {
      result = xor(result, factor);
    }
    factor = double(factor);
  }
  return result;
};

const createBoxes = () => {
  const forward = new Uint8Array(256);
  const backward = new Uint8Array(256);
  // Walk the field with a generator and its inverse side by side.
  let value = 1;
  let inverse = 1;
  const store = (from: number, source: number) => {
    let mixed = xor(source, 0x63);
    let turned = source;
    for (let turn = 0; turn < 4; turn += 1) {
      turned = ((turned * 2) % 256) + Math.floor(turned / 128);
      mixed = xor(mixed, turned);
    }
    forward[from] = mixed;
    backward[mixed] = from;
  };
  store(0, 0);
  for (let step = 0; step < 255; step += 1) {
    store(value, inverse);
    value = multiply(value, 3);
    inverse = multiply(inverse, 0xf6);
  }
  return { backward, forward };
};
let boxes: ReturnType<typeof createBoxes> | undefined;
const getBoxes = () => {
  boxes ??= createBoxes();
  return boxes;
};

const blockSize = 16;
const rounds = 14;
const xorBytes = (left: Uint8Array, right: Uint8Array) =>
  left.map((byte, index) => xor(byte, right[index] ?? 0));
const substitute = (bytes: Uint8Array, box: Uint8Array) =>
  bytes.map((byte) => box[byte] ?? 0);

const expandKey = (key: Uint8Array) => {
  const { forward } = getBoxes();
  const words = Array.from({ length: 8 }, (_, index) =>
    key.slice(index * 4, index * 4 + 4)
  );
  let constant = 1;
  for (let index = 8; index < (rounds + 1) * 4; index += 1) {
    let word = words[index - 1] ?? new Uint8Array(4);
    if (index % 8 === 0) {
      word = substitute(
        Uint8Array.of(word[1] ?? 0, word[2] ?? 0, word[3] ?? 0, word[0] ?? 0),
        forward
      );
      word[0] = xor(word[0] ?? 0, constant);
      constant = double(constant);
    } else if (index % 8 === 4) {
      word = substitute(word, forward);
    }
    words.push(xorBytes(word, words[index - 8] ?? new Uint8Array(4)));
  }
  return Array.from({ length: rounds + 1 }, (_, round) =>
    Uint8Array.from(
      words.slice(round * 4, round * 4 + 4).flatMap((word) => [...word])
    )
  );
};

const shiftRows = (block: Uint8Array, direction: 1 | -1) =>
  block.map((_, index) => {
    const row = index % 4;
    return block[(index + direction * row * 4 + blockSize) % blockSize] ?? 0;
  });
const mixColumns = (block: Uint8Array, factors: readonly number[]) =>
  block.map((_, index) => {
    const row = index % 4;
    let mixed = 0;
    for (const [offset, factor] of factors.entries()) {
      const source = block[index - row + ((row + offset) % 4)] ?? 0;
      mixed = xor(mixed, multiply(source, factor));
    }
    return mixed;
  });

const emptyKey = new Uint8Array(blockSize);
const encryptBlock = (block: Uint8Array, keys: readonly Uint8Array[]) => {
  const { forward } = getBoxes();
  let state = xorBytes(block, keys[0] ?? emptyKey);
  for (let round = 1; round <= rounds; round += 1) {
    state = shiftRows(substitute(state, forward), 1);
    if (round < rounds) {
      state = mixColumns(state, [2, 3, 1, 1]);
    }
    state = xorBytes(state, keys[round] ?? emptyKey);
  }
  return state;
};
const decryptBlock = (block: Uint8Array, keys: readonly Uint8Array[]) => {
  const { backward } = getBoxes();
  let state = xorBytes(block, keys[rounds] ?? emptyKey);
  for (let round = rounds - 1; round >= 0; round -= 1) {
    state = substitute(shiftRows(state, -1), backward);
    state = xorBytes(state, keys[round] ?? emptyKey);
    if (round > 0) {
      state = mixColumns(state, [14, 11, 13, 9]);
    }
  }
  return state;
};

const join = (...parts: Uint8Array[]) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));
const deriveKey = (passphrase: string, salt: Uint8Array) => {
  const secret = new TextEncoder().encode(passphrase);
  let previous: Uint8Array = new Uint8Array(0);
  let derived: Uint8Array = new Uint8Array(0);
  while (derived.length < 48) {
    previous = md5Bytes(join(previous, secret, salt));
    derived = join(derived, previous);
  }
  return {
    keys: expandKey(derived.slice(0, 32)),
    start: derived.slice(32, 48),
  };
};

const header = new TextEncoder().encode("Salted__");
const hasHeader = (bytes: Uint8Array) =>
  header.every((byte, index) => bytes[index] === byte);

/** Encrypt text. The result is the base64 text that CryptoJS and OpenSSL read. */
export const encryptText = (
  text: string,
  passphrase: string,
  salt = crypto.getRandomValues(new Uint8Array(8))
) => {
  if (salt.length !== 8) {
    throw new RangeError("The salt must have 8 bytes");
  }
  const { keys, start } = deriveKey(passphrase, salt);
  const plain = new TextEncoder().encode(text);
  const fill = blockSize - (plain.length % blockSize);
  const padded = join(plain, new Uint8Array(fill).fill(fill));
  const blocks: Uint8Array[] = [header, salt];
  let previous = start;
  for (let offset = 0; offset < padded.length; offset += blockSize) {
    const block = padded.slice(offset, offset + blockSize);
    previous = encryptBlock(xorBytes(block, previous), keys);
    blocks.push(previous);
  }
  return btoa(String.fromCodePoint(...join(...blocks)));
};

/** Decrypt text of encryptText. Throws when the text or the passphrase is wrong. */
export const decryptText = (encoded: string, passphrase: string) => {
  const bytes = Uint8Array.from(
    atob(encoded),
    (character) => character.codePointAt(0) ?? 0
  );
  const salted = hasHeader(bytes);
  const body = salted ? bytes.slice(16) : bytes;
  if (body.length === 0 || body.length % blockSize) {
    throw new Error("The encrypted text is incomplete");
  }
  const { keys, start } = deriveKey(
    passphrase,
    salted ? bytes.slice(8, 16) : new Uint8Array(0)
  );
  const blocks: Uint8Array[] = [];
  let previous = start;
  for (let offset = 0; offset < body.length; offset += blockSize) {
    const block = body.slice(offset, offset + blockSize);
    blocks.push(xorBytes(decryptBlock(block, keys), previous));
    previous = block;
  }
  const padded = join(...blocks);
  const plain = padded.slice(0, padded.length - (padded.at(-1) ?? 0));
  return new TextDecoder("utf-8", { fatal: true }).decode(plain);
};
