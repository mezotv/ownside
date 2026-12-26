import type { Logger } from "./logger.js";
import { isOptions } from "./options.js";
import type { Option, Options } from "./options.js";
import {
  all,
  filledText,
  number,
  openRecord,
  required,
  text,
} from "./schema.js";
import type { Rule } from "./schema.js";

const mediaRule = openRecord({
  contentType: filledText,
  friendlyName: filledText,
  length: required(number),
  name: filledText,
  streamType: filledText,
});
const breakRule = openRecord({
  friendlyName: filledText,
  index: number,
  offset: number,
});
const adRule = openRecord({
  friendlyName: filledText,
  length: number,
  name: filledText,
  podPosition: number,
});
const chapterRule = openRecord({
  friendlyName: filledText,
  index: number,
  length: number,
  offset: number,
});
const qualityRule = openRecord({
  bitrate: number,
  droppedFrames: number,
  framesPerSecond: number,
  timeToStart: number,
});
const stateRule = all(text, (value) => {
  if (!/^\w{1,64}$/u.test(String(value))) {
    throw new Error("This is not a valid state name.");
  }
  return value;
});

/** Build the objects that a player passes to the tracker. */
export const createMediaObjects = (logger: Logger) => {
  // Players should not break because of one wrong value, so it only warns.
  const make = (label: string, rule: Rule, details: Option): Options => {
    try {
      const checked = rule(details);
      return isOptions(checked) ? checked : { name: checked };
    } catch (error) {
      logger.warn(
        `An error occurred while creating the ${label} Object.`,
        error instanceof Error ? error : String(error)
      );
      return {};
    }
  };
  const wrapped = (
    key: string,
    label: string,
    rule: Rule,
    details: Options
  ): Options => {
    const made = make(label, rule, details);
    return Object.keys(made).length > 0 ? { [key]: made } : {};
  };
  return {
    createAdBreakObject: (name: string, position: number, startTime: number) =>
      wrapped("advertisingPodDetails", "Ad Break", breakRule, {
        friendlyName: name,
        index: startTime,
        offset: position,
      }),
    createAdObject: (
      name: string,
      id: string,
      position: number,
      length: number
    ) =>
      wrapped("advertisingDetails", "Advertising", adRule, {
        friendlyName: name,
        length,
        name: id,
        podPosition: position,
      }),
    createChapterObject: (
      name: string,
      position: number,
      length: number,
      startTime: number
    ) =>
      wrapped("chapterDetails", "Chapter", chapterRule, {
        friendlyName: name,
        index: startTime,
        length,
        offset: position,
      }),
    createMediaObject: (
      friendlyName: string,
      name: string,
      length: number,
      contentType: string,
      streamType: string
    ) =>
      wrapped("sessionDetails", "Media", mediaRule, {
        contentType,
        friendlyName,
        length: Number.isFinite(length) ? Math.round(length) : length,
        name,
        streamType,
      }),
    createQoEObject: (
      bitrate: number,
      droppedFrames: number,
      fps: number,
      startupTime: number
    ) =>
      make("QOE", qualityRule, {
        bitrate,
        droppedFrames,
        framesPerSecond: fps,
        timeToStart: startupTime,
      }),
    createStateObject: (stateName: string) =>
      make("State", stateRule, stateName),
  };
};
