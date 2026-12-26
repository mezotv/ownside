import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { names } from "../names.js";
import type { Answer, Reply } from "./answers.js";

const stateKey = names.test;
const progressKey = names.testProgress;
/** Hotjar shows its instructions for participants here and opens the tested site from it. */
const participantOrigin = "https://voc.hotjar.com";

const isHotjar = (hostname: string) =>
  hostname === "hotjar.com" || hostname.endsWith(".hotjar.com");
/** Only Hotjar's own windows may lead a participant to the next task. */
export const isHotjarOrigin = (origin: string) =>
  URL.canParse(origin) &&
  new URL(origin).protocol === "https:" &&
  isHotjar(new URL(origin).hostname);

const describesTest = (parameters: URLSearchParams) =>
  parameters.has("project_uuid") ||
  (parameters.get("is_preview") === "1"
    ? parameters.has("task_uuid")
    : ["response_uuid", "task_uuid", "participation_uuid"].every((name) =>
        parameters.has(name)
      ));
const decode = (text: string) => {
  try {
    return atob(text);
  } catch {
    return "";
  }
};
/** Find the address with the IDs of the test, in the referrer or in the page address. */
const findInvitation = () => {
  if (!URL.canParse(document.referrer)) {
    return;
  }
  const referrer = new URL(document.referrer);
  const { hostname, origin, pathname, searchParams } = referrer;
  const isPreview =
    searchParams.get("is_preview") === "1" &&
    isHotjar(hostname) &&
    pathname.includes("research/projects/tests");
  if (origin !== participantOrigin && !isPreview) {
    return;
  }
  if (describesTest(searchParams)) {
    return referrer.href;
  }
  const query = decode(
    new URLSearchParams(location.search).get("hj_uut") ?? ""
  );
  if (
    origin === participantOrigin &&
    describesTest(new URLSearchParams(query))
  ) {
    const address = new URL(participantOrigin);
    address.search = query;
    return address.href;
  }
};

const read = () => parseFields(readStorage("sessionStorage", stateKey));

/** The test that this tab takes part in. It survives page loads. */
export const testState = {
  clear() {
    writeStorage("sessionStorage", stateKey, null);
    writeStorage("sessionStorage", progressKey, null);
  },
  /** Read an ID that Hotjar put in the address of the test. */
  parameter(name: string) {
    const referrer = textOf(read()?.referrer);
    return referrer && URL.canParse(referrer)
      ? new URL(referrer).searchParams.get(name) || undefined
      : undefined;
  },
  /** The origin of the Hotjar page that started the test. */
  sender() {
    const origin = URL.parse(textOf(read()?.referrer) ?? "")?.origin ?? "";
    return isHotjarOrigin(origin) ? origin : undefined;
  },
  update(changes: Fields) {
    writeStorage(
      "sessionStorage",
      stateKey,
      JSON.stringify({ ...read(), ...changes })
    );
  },
  get values(): Fields {
    return read() ?? {};
  },
};
/** Tell whether this tab takes part in a user test, and remember a new invitation. */
export const joinsTest = () => {
  const joined = read() !== undefined;
  const referrer = findInvitation();
  if (referrer) {
    testState.update({ referrer });
  }
  return joined || referrer !== undefined;
};

export interface TestProgress {
  /** Every complete reply by the ID of its question, including one that is not sent yet. */
  drafts: Map<string, Reply>;
  given: Fields[];
  index: number;
  seen: string[];
}
const writeAnswer = ({ comment, index, text }: Answer, isChoice: boolean) => ({
  answerIndex: index,
  answerText: text,
  comment,
  ...(isChoice && { isValid: true }),
});
const readAnswer = (raw: Fields): Answer => {
  const comment = textOf(raw.comment);
  return {
    index: numberOf(raw.answerIndex) ?? null,
    text: textOf(raw.answerText) ?? "",
    ...(comment && { comment }),
  };
};

export const readProgress = (): TestProgress => {
  const raw = parseFields(readStorage("sessionStorage", progressKey)) ?? {};
  const drafts = new Map<string, Reply>();
  for (const [uuid, value] of Object.entries(fieldsOf(raw.answers))) {
    if (Array.isArray(value)) {
      drafts.set(uuid, value.filter(isFields).map(readAnswer));
    } else if (isFields(value)) {
      drafts.set(uuid, readAnswer(value));
    }
  }
  return {
    drafts,
    given: listOf(raw.questionAnswers).filter(isFields),
    index: numberOf(raw.questionIndex) ?? 0,
    seen: listOf(raw.questionsSeen).flatMap((uuid) => textOf(uuid) ?? []),
  };
};
export const writeProgress = ({ drafts, given, index, seen }: TestProgress) =>
  writeStorage(
    "sessionStorage",
    progressKey,
    JSON.stringify({
      answers: Object.fromEntries(
        Array.from(drafts, ([uuid, reply]) => [
          uuid,
          // The first question is the task itself.
          Array.isArray(reply)
            ? reply.map((answer) => writeAnswer(answer, true))
            : writeAnswer(reply, uuid === seen[0]),
        ])
      ),
      questionAnswers: given,
      questionIndex: index,
      questionsSeen: seen,
    })
  );
export const clearProgress = () =>
  writeStorage("sessionStorage", progressKey, null);
