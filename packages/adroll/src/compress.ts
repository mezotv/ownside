const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$";

/** Collect numbers, lowest bit first, in characters of six bits. */
const bitWriter = () => {
  let text = "";
  let current = 0;
  let filled = 0;
  const bit = (value: number) => {
    current = current * 2 + value;
    filled += 1;
    if (filled === 6) {
      text += alphabet.charAt(current);
      current = 0;
      filled = 0;
    }
  };
  return {
    finish() {
      // The format always ends with at least one padding bit.
      const padding = 6 - filled;
      for (let index = 0; index < padding; index += 1) {
        bit(0);
      }
      return text;
    },
    write(value: number, width: number) {
      let rest = value;
      for (let index = 0; index < width; index += 1) {
        bit(rest % 2);
        rest = Math.floor(rest / 2);
      }
    },
  };
};

/**
 * Compress text in the format of `compressToEncodedURIComponent` in lz-string:
 * LZ78 phrases with growing code widths. Codes 0 to 2 mean a new 8-bit character,
 * a new 16-bit character and the end.
 */
export const compress = (text: string) => {
  const writer = bitWriter();
  const phrases = new Map<string, number>();
  const unseen = new Set<string>();
  let width = 2;
  let room = 2;
  let next = 3;
  const grow = () => {
    room -= 1;
    if (room === 0) {
      room = 2 ** width;
      width += 1;
    }
  };
  const emit = (phrase: string) => {
    if (unseen.delete(phrase)) {
      const code = phrase.codePointAt(0) ?? 0;
      writer.write(code < 256 ? 0 : 1, width);
      writer.write(code, code < 256 ? 8 : 16);
      grow();
    } else {
      writer.write(phrases.get(phrase) ?? 0, width);
    }
    grow();
  };
  let phrase = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    if (!phrases.has(character)) {
      phrases.set(character, next);
      next += 1;
      unseen.add(character);
    }
    const longer = phrase + character;
    if (phrases.has(longer)) {
      phrase = longer;
    } else {
      emit(phrase);
      phrases.set(longer, next);
      next += 1;
      phrase = character;
    }
  }
  if (phrase) {
    emit(phrase);
  }
  writer.write(2, width);
  return writer.finish();
};

/** Text as one character per UTF-8 byte. */
export const utf8Bytes = (text: string) => unescape(encodeURIComponent(text));
