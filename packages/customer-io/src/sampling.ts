import type { Sampler } from "@ownside/analytics-js/routing";
import {
  fieldsOf,
  isNumber,
  isText,
  readPath,
} from "@ownside/analytics-js/values";
import { md5Hex } from "@ownside/core/digests";

/**
 * Keep an event by the hash of one of its values. The arithmetic of the original
 * fails for almost every hash, and a failure drops the event for the destination.
 * Only a hash that starts with eight letters or zeros counts as zero and stays.
 */
const isKept = (hash: string) => /^[0a-f]{8}/u.test(hash);

/** Decide on a sampled event, from the "sample_event" settings. */
export const sampleEvent: Sampler = (config, event) => {
  const { path, percent } = fieldsOf(config.sample);
  const share = isNumber(percent) ? percent : 0;
  if (share <= 0 || share >= 1) {
    return share >= 1;
  }
  if (!isText(path) || !path) {
    return Math.random() <= share;
  }
  const text = JSON.stringify(readPath(event, path)) ?? "undefined";
  return isKept(md5Hex(text));
};
