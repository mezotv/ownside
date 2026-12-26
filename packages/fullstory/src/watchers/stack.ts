import type { Value } from "@ownside/core/values";

const chromeLine = /^\s*at .*(?:\S+:\d+|native|<anonymous>)/u;
const emptyLine = /^(?:eval@)?(?:\[native code\])?$/u;
const unnamed = new Set(["eval", "<anonymous>"]);

type Place = [file: string, line: number, column: number];

const placeOf = (text: string): Place => {
  if (!text.includes(":")) {
    return ["", -1, -1];
  }
  const match =
    /^(?<file>.+?)(?::(?<line>\d+))?(?::(?<column>\d+))?$/u.exec(
      text.replaceAll(/[()]/gu, "")
    )?.groups ?? {};
  return [
    match.file ?? "",
    Number(match.line ?? -1),
    Number(match.column ?? -1),
  ];
};

/** Chrome writes "at name (file:line:column)". */
const chromeFrame = (text: string): [string, ...Place] => {
  let line = text;
  if (line.includes("(eval ")) {
    // Code that runs through `eval` names the place of the call first. Keep only that one.
    line = line
      .replaceAll("eval code", "eval")
      .replaceAll(/\(eval at [^()]*|\),.*$/gu, "");
  }
  const words = line
    .trimStart()
    .replaceAll("(eval code", "(")
    .replace("(native code)", "")
    .split(/\s+/u)
    .slice(1);
  const [file, ...position] = placeOf(words.pop() ?? "");
  return [words.join(" "), unnamed.has(file) ? "" : file, ...position];
};

/** Firefox and Safari write "name@file:line:column". */
const otherFrame = (text: string): [string, ...Place] => {
  const line = text.replaceAll(
    / line (?<line>\d+)(?:>eval line \d+)*>eval:\d+:\d+/gu,
    ":$<line>"
  );
  if (!line.includes("@") && !line.includes(":")) {
    return [line, "", -1, -1];
  }
  const parts = line.split("@");
  const place = placeOf(parts.pop() ?? "");
  return [parts.join("@"), ...place];
};

/** Read the calls that led to an error from its text. */
export const readStack = (
  stack: string,
  clean: (text: string) => string
): Value[][] => {
  const lines = stack.split("\n");
  const chrome = lines.filter((line) => chromeLine.test(line));
  const frames =
    chrome.length > 0
      ? chrome.map(chromeFrame)
      : lines.filter((line) => !emptyLine.test(line)).map(otherFrame);
  return frames.map(([name, file, ...position]) => [
    name,
    clean(file),
    ...position,
  ]);
};
