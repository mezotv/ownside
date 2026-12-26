import { replyText } from "@ownside/core/request";
import type { Fields } from "@ownside/core/values";
import { isText, parseFields, parseValue, textOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import type { Step } from "./guide-types.js";
import { fileOf } from "./guide-validation.js";
import { createTrustedOrigins, hashOf } from "./trusted-origins.js";

/** The original gets some content as a script that calls it with the data. */
const dataIn = (text: string) =>
  parseFields(text) ??
  parseFields(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));

const longestContent = 10 * 1024 * 1024;
const strengths = ["sha512", "sha384", "sha256"];
/** The checksum in the address of a script. The browser compares it. */
const integrityIn = (source: string) => {
  const parameters = URL.parse(source, location.href)?.searchParams;
  const name = strengths.find((item) => parameters?.get(item));
  const value = name && parameters?.get(name);
  return value
    ? `${name}-${value.replaceAll("-", "+").replaceAll("_", "/")}`
    : undefined;
};
/** The files that can hold the nodes of a step, and the fields with their checksums. */
const files = [
  { checksum: "domHash", name: "domUrl" },
  { checksum: "domJsonpHash", isScript: true, name: "domJsonpUrl" },
  { checksum: "contentHash", isScript: true, name: "contentUrl" },
];
const fileFor = ({ data }: Step) =>
  files.find(({ name }) => textOf(data[name]));
/** Pendo makes the checksum of a data file from its values, without extra spaces. */
const checksumOf = (text: string) => {
  const value = parseValue(text);
  return hashOf(value instanceof Object ? JSON.stringify(value) : text);
};
/** True for a step whose content is on the content host. */
export const isRemote = ({ data }: Step) =>
  Boolean(data.contentUrl) || Boolean(data.domJsonpUrl);
/** Load the nodes of a step from the content host, once for every guide language. */
export const createGuideContent = ({ config, signal }: Context) => {
  const loaded = new Map<string, Promise<Fields | undefined>>();
  /** Files whose content is not what the account published. */
  const refused = new Set<string>();
  const origins = createTrustedOrigins(config);
  const allowed = (source: string) => {
    const url = URL.parse(source, location.href);
    return (
      url !== null &&
      ["http:", "https:"].includes(url.protocol) &&
      origins.allowsContent(url.origin)
    );
  };
  const load = async (step: Step, source: string) => {
    const { checksum = "", isScript = false } = fileFor(step) ?? {};
    const isChecked = config.flag("guideValidation");
    const integrity = isChecked && isScript ? integrityIn(source) : undefined;
    if (!allowed(source)) {
      throw new Error(
        "The guide content comes from an origin that is not allowed"
      );
    }
    const response = await fetch(source, {
      signal,
      ...(integrity && { integrity }),
    });
    if (!response.ok) {
      throw new Error(`Received status code ${response.status}`);
    }
    const text = await replyText(response, longestContent, signal);
    if (text === undefined) {
      throw new Error("The guide content is too long");
    }
    const expected = textOf(step.data[checksum]) ?? fileOf(source);
    if (isChecked && !integrity && checksumOf(text) !== expected) {
      refused.add(source);
      throw new Error(`Unable to verify content at "${source}"`);
    }
    return dataIn(text);
  };
  return {
    async fetch(step: Step) {
      if (step.content || step.guide.control) {
        return;
      }
      const source = step.data[fileFor(step)?.name ?? ""];
      if (!isText(source) || !source) {
        return;
      }
      const key = `${step.id}.${step.guide.language ?? "default"}`;
      const content = loaded.get(key) ?? load(step, source);
      loaded.set(key, content);
      try {
        step.content = await content;
      } catch (error) {
        if (!refused.has(source)) {
          loaded.delete(key);
        }
        throw error;
      }
    },
    /** True after the content of a step failed its check. */
    isRefused: ({ data }: Step) =>
      files.some(({ name }) => refused.has(String(data[name]))),
    reset: () => loaded.clear(),
  };
};
export type GuideContent = ReturnType<typeof createGuideContent>;
