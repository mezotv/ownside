import { arson } from "./arson.js";
import { arrayOf, itemsOf, isNumeric } from "./items.js";
import type { Item, Items } from "./items.js";
import { fieldsOfMessage } from "./schema.js";
import type { Field, MessageName } from "./schema.js";

const varintWire = 0;
const doubleWire = 1;
const bytesWire = 2;
const floatWire = 5;
const encoder = new TextEncoder();

/** A byte buffer that grows as fields are written to it. */
const createWriter = () => {
  let bytes = new Uint8Array(256);
  let length = 0;
  const reserve = (extra: number) => {
    if (length + extra > bytes.length) {
      const grown = new Uint8Array(Math.max(bytes.length * 2, length + extra));
      grown.set(bytes);
      bytes = grown;
    }
  };
  const push = (byte: number) => {
    reserve(1);
    bytes[length] = byte;
    length += 1;
  };
  const small = (value: number) => {
    let rest = value;
    while (rest > 127) {
      push((rest % 128) + 128);
      rest = Math.floor(rest / 128);
    }
    push(rest);
  };
  const raw = (chunk: Uint8Array) => {
    reserve(chunk.length);
    bytes.set(chunk, length);
    length += chunk.length;
  };
  return {
    block(chunk: Uint8Array) {
      small(chunk.length);
      raw(chunk);
    },
    finish: () => bytes.slice(0, length),
    fixed(value: number, size: 4 | 8) {
      const view = new DataView(new ArrayBuffer(size));
      if (size === 4) {
        view.setFloat32(0, value, true);
      } else {
        view.setFloat64(0, value, true);
      }
      raw(new Uint8Array(view.buffer));
    },
    raw,
    tag(field: number, wire: number) {
      small(field * 8 + wire);
    },
    varint(value: number) {
      if (value >= 0) {
        small(value);
        return;
      }
      // Negative integers take the full ten bytes of their 64-bit form.
      let rest = BigInt.asUintN(64, BigInt(value));
      while (rest > 127n) {
        push(Number(rest % 128n) + 128);
        rest /= 128n;
      }
      push(Number(rest));
    },
  };
};
type Writer = ReturnType<typeof createWriter>;

const whole = (value: Item) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? number : 0;
};
const integers = new Map<string, (value: Item) => number>([
  ["bool", (value) => (value ? 1 : 0)],
  // Protocol integers wrap at 32 bits like the original.
  ["int32", (value) => Math.trunc(new Int32Array([whole(value)])[0] ?? 0)],
  ["int64", whole],
  [
    "sint32",
    (value) => {
      const [number = 0] = new Int32Array([whole(value)]);
      return number < 0 ? -number * 2 - 1 : number * 2;
    },
  ],
  ["uint32", (value) => new Uint32Array([whole(value)])[0] ?? 0],
  ["uint64", (value) => Math.max(0, whole(value))],
]);

const enumValue = ({ members }: Field, value: Item) => {
  if (isNumeric(value)) {
    return value;
  }
  const index = members.indexOf(String(value));
  return index === -1 ? undefined : index;
};

/** Encodes a block. Messages contain further messages, so writers receive it. */
type Encode = (type: string, value: Item) => Uint8Array;

const writeOne = (
  writer: Writer,
  field: Field,
  value: Item,
  encode: Encode
) => {
  const { number, type } = field;
  if (field.members.length > 0) {
    const index = enumValue(field, value);
    if (index !== undefined) {
      writer.tag(number, varintWire);
      writer.varint(index);
    }
    return;
  }
  const integer = integers.get(type);
  if (integer) {
    writer.tag(number, varintWire);
    writer.varint(integer(value));
  } else if (type === "double") {
    writer.tag(number, doubleWire);
    writer.fixed(Number(value), 8);
  } else if (type === "float") {
    writer.tag(number, floatWire);
    writer.fixed(Number(value), 4);
  } else {
    writer.tag(number, bytesWire);
    writer.block(encode(type, value));
  }
};

const packed = (type: string, values: readonly Item[]) => {
  const writer = createWriter();
  const integer = integers.get(type);
  for (const value of values) {
    if (integer) {
      writer.varint(integer(value));
    } else {
      writer.fixed(Number(value), 8);
    }
  }
  return writer.finish();
};

const writeField = (
  writer: Writer,
  field: Field,
  value: Item,
  encode: Encode
) => {
  const { entry, number, repeated, type } = field;
  if (entry !== undefined) {
    for (const [key, item] of Object.entries(itemsOf(value))) {
      const inner = createWriter();
      inner.tag(1, bytesWire);
      inner.block(encoder.encode(key));
      writeOne(inner, { ...field, number: 2, type: entry }, item, encode);
      writer.tag(number, bytesWire);
      writer.block(inner.finish());
    }
  } else if (!repeated) {
    writeOne(writer, field, value, encode);
  } else if (integers.has(type) || type === "double") {
    const values = arrayOf(value);
    if (values.length > 0) {
      writer.tag(number, bytesWire);
      writer.block(packed(type, values));
    }
  } else {
    for (const item of arrayOf(value)) {
      writeOne(writer, field, item, encode);
    }
  }
};

const encodeBlock: Encode = (type, value) => {
  if (type === "string") {
    return encoder.encode(String(value));
  }
  if (type === "bytes") {
    return value instanceof Uint8Array ? value : new Uint8Array();
  }
  const writer = createWriter();
  if (type === "value") {
    writer.tag(2, bytesWire);
    writer.block(encoder.encode(arson(value)));
    return writer.finish();
  }
  const values = itemsOf(value);
  for (const field of fieldsOfMessage(type) ?? []) {
    const item = values[field.name];
    const isMissing = item === undefined || item === null;
    // A reference to an earlier body takes the place of the body.
    if (field.always ? values.bodyReferenceSeqID === undefined : !isMissing) {
      writeField(writer, field, item, encodeBlock);
    }
  }
  return writer.finish();
};

/** Encode one message. Absent fields are left out and zero values are kept. */
export const encodeMessage = (name: MessageName, value: Items) =>
  encodeBlock(name, value);
