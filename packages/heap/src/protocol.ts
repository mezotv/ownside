import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/**
 * The messages of Heap's collection API. Heap keeps them as protobuf JSON in web
 * storage and sends them as protobuf. A field that is `explicit` keeps empty text.
 */
type Kind = "text" | "explicit" | "choice" | "time" | "map" | Schema;
type Field = readonly [
  name: string,
  number: number,
  kind: Kind,
  isRepeated?: boolean,
];
type Schema = readonly Field[];

const empty: Schema = [];
const library: Schema = [
  ["name", 1, "text"],
  ["version", 2, "text"],
  ["platform", 3, "text"],
  ["properties", 4, "map"],
];
const application: Schema = [
  ["name", 1, "explicit"],
  ["identifier", 2, "explicit"],
  ["versionString", 3, "explicit"],
];
const device: Schema = [
  ["userAgent", 3, "explicit"],
  [
    "uach",
    13,
    [
      ["platformVersion", 1, "text"],
      ["browserVersion", 2, "text"],
      ["model", 3, "explicit"],
    ],
  ],
];
const pageview: Schema = [
  ["id", 1, "text"],
  ["time", 2, "time"],
  ["title", 4, "explicit"],
  [
    "url",
    5,
    [
      ["domain", 1, "text"],
      ["path", 2, "text"],
      ["query", 3, "text"],
      ["hash", 4, "text"],
    ],
  ],
  ["sourceProperties", 6, "map"],
  ["previousPage", 7, "explicit"],
  ["properties", 8, "map"],
];
const session: Schema = [
  ["id", 1, "text"],
  ["time", 2, "time"],
  ["referrer", 3, "explicit"],
  [
    "utm",
    5,
    [
      ["source", 1, "text"],
      ["medium", 2, "text"],
      ["term", 3, "text"],
      ["content", 4, "text"],
      ["campaign", 5, "text"],
    ],
  ],
  ["initialPageviewInfo", 6, pageview],
];
const node: Schema = [
  ["nodeName", 1, "explicit"],
  ["nodeHtmlClass", 2, "explicit"],
  ["nodeId", 3, "explicit"],
  ["nodeText", 4, "explicit"],
  ["href", 5, "explicit"],
  ["attributes", 8, "map"],
];
const event: Schema = [
  [
    "custom",
    1,
    [
      ["name", 1, "text"],
      ["properties", 2, "map"],
      ["sourceProperties", 3, "map"],
    ],
  ],
  [
    "interaction",
    2,
    [
      ["builtin", 3, "choice"],
      ["hierarchy", 4, "explicit"],
      ["nodes", 5, node, true],
      ["sourceProperties", 6, "map"],
    ],
  ],
];
const contentsquare: Schema = [
  ["csPid", 1, "text"],
  ["csPvid", 2, "text"],
  ["csSn", 3, "text"],
  ["csTs", 4, "text"],
  ["csUu", 5, "text"],
];
const message: Schema = [
  ["id", 1, "text"],
  ["envId", 2, "text"],
  ["userId", 3, "text"],
  ["time", 4, "time"],
  ["baseLibrary", 5, library],
  ["sourceLibrary", 6, library],
  ["application", 7, application],
  ["device", 8, device],
  ["sessionInfo", 9, session],
  ["pageviewInfo", 10, pageview],
  ["properties", 11, "map"],
  ["session", 12, empty],
  ["pageview", 13, empty],
  ["event", 14, event],
  ["sessionReplay", 17, "explicit"],
  ["identity", 19, "text"],
  ["csProperties", 20, contentsquare],
];
export const schemas = {
  identity: [
    ["envId", 1, "text"],
    ["userId", 2, "text"],
    ["identity", 3, "text"],
    ["time", 4, "time"],
    ["library", 5, library],
  ],
  message,
  user: [
    ["envId", 1, "text"],
    ["userId", 2, "text"],
    ["properties", 3, "map"],
    ["initialDevice", 4, device],
    ["initialApplication", 5, application],
    ["library", 6, library],
    ["initialSessionInfo", 7, session],
    ["sessionReplay", 8, "text"],
  ],
} satisfies Record<string, Schema>;

const choices = [
  "BUILTIN_KIND_UNSPECIFIED",
  "BUILTIN_KIND_CLICK",
  "BUILTIN_KIND_TOUCH",
  "BUILTIN_KIND_CHANGE",
  "BUILTIN_KIND_SUBMIT",
];

const jsonMap = (value: Value) => {
  const entries = Object.entries(fieldsOf(value)).map(([key, member]) => [
    key,
    isPresent(member) && member !== "" ? { string: String(member) } : {},
  ]);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};
type Convert = (schema: Schema, data: Fields) => Fields;
const jsonMember = (convert: Convert, kind: Kind, value: Value): Value => {
  switch (kind) {
    case "text": {
      return value === "" ? undefined : String(value);
    }
    case "explicit": {
      return String(value);
    }
    case "time": {
      return new Date(numberOf(value) ?? 0).toISOString().replace(".000Z", "Z");
    }
    case "map": {
      return jsonMap(value);
    }
    case "choice": {
      return value;
    }
    default: {
      return isFields(value) ? convert(kind, value) : undefined;
    }
  }
};
/** Turn plain data into protobuf JSON. Empty members are left out. */
export const toJson: Convert = (schema, data) => {
  const entries = schema.flatMap(([name, , kind, isRepeated]) => {
    const value = data[name];
    if (!isPresent(value)) {
      return [];
    }
    const member = isRepeated
      ? listOf(value).map((item) => jsonMember(toJson, kind, item))
      : jsonMember(toJson, kind, value);
    return member === undefined ? [] : [[name, member]];
  });
  return Object.fromEntries(entries);
};

const variable = (value: number) => {
  const bytes: number[] = [];
  let rest = value;
  while (rest > 127) {
    bytes.push((rest % 128) + 128);
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return bytes;
};
const encoder = new TextEncoder();
const block = (number: number, bytes: readonly number[]) => [
  ...variable(number * 8 + 2),
  ...variable(bytes.length),
  ...bytes,
];
const whole = (number: number, value: number) =>
  value === 0 ? [] : [...variable(number * 8), ...variable(value)];
const text = (number: number, value: string) =>
  block(number, [...encoder.encode(value)]);

const encodeMap = (number: number, value: Value) =>
  Object.entries(fieldsOf(value)).flatMap(([key, member]) => {
    const content = textOf(fieldsOf(member).string);
    return block(number, [
      ...text(1, key),
      ...block(2, content === undefined ? [] : text(1, content)),
    ]);
  });
type Encode = (schema: Schema, json: Fields) => number[];
const encodeMember = (
  nested: Encode,
  number: number,
  kind: Kind,
  value: Value
): number[] => {
  switch (kind) {
    case "text":
    case "explicit": {
      return text(number, String(value));
    }
    case "time": {
      const time = Date.parse(String(value));
      const seconds = Math.floor(time / 1000);
      return block(number, [
        ...whole(1, seconds),
        ...whole(2, (time - seconds * 1000) * 1_000_000),
      ]);
    }
    case "map": {
      return encodeMap(number, value);
    }
    case "choice": {
      return [
        ...variable(number * 8),
        ...variable(Math.max(0, choices.indexOf(String(value)))),
      ];
    }
    default: {
      return block(number, nested(kind, fieldsOf(value)));
    }
  }
};
/** Turn protobuf JSON into the bytes that Heap receives. */
export const encode: Encode = (schema, json) => {
  const bytes: number[] = [];
  for (const [name, number, kind, isRepeated] of schema) {
    const value = json[name];
    if (isPresent(value)) {
      const items = isRepeated ? listOf(value) : [value];
      for (const item of items) {
        for (const byte of encodeMember(encode, number, kind, item)) {
          bytes.push(byte);
        }
      }
    }
  }
  return bytes;
};
/** Join tracked messages into one request. */
export const encodeBatch = (messages: readonly Fields[]) =>
  Uint8Array.from(
    messages.flatMap((entry) => block(1, encode(schemas.message, entry)))
  );
