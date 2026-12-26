import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Experiments } from "./experiments.js";
import type { Hub } from "./hub.js";

type Group = "container" | "floating" | "overlay" | "background";
/** Content that uses the same place on the page belongs to one group. */
export const groupOf = (item: Fields): Group => {
  if (fieldsOf(item.attributes).steps) {
    return "overlay";
  }
  switch (item.type) {
    case "banner":
    case "persistent": {
      return "background";
    }
    case "launchpad": {
      return "floating";
    }
    case "embed": {
      return "container";
    }
    default: {
      return "overlay";
    }
  }
};
/** The place an embed asks for, so that two do not share one. */
const placeOf = (item: Fields) => {
  const trait = listOf(item.traits)
    .map(fieldsOf)
    .find(({ type }) => type === "@appcues/inline");
  const target = fieldsOf(fieldsOf(trait?.config).target);
  if (!trait || Object.keys(target).length === 0) {
    return;
  }
  const { order, text } = fieldsOf(target.filters);
  return JSON.stringify([
    target.selector ?? null,
    Number.isFinite(order) ? order : null,
    isText(text) ? text.trim() : "",
  ]);
};
const isFlow = (item: Fields) => Boolean(fieldsOf(item.attributes).steps);
interface Choice {
  contents: Fields[];
  experiences: Fields[];
}
export const choose = (items: Fields[]): Choice => {
  const of = (group: Group) => items.filter((item) => groupOf(item) === group);
  const overlays = of("overlay");
  const [first] = overlays;
  const embeds = new Map<string, Fields>();
  for (const item of of("container")) {
    const place = placeOf(item);
    if (place && !embeds.has(place)) {
      embeds.set(place, item);
    }
  }
  return {
    contents: first && isFlow(first) ? overlays.filter(isFlow) : [],
    experiences: [
      ...(first && !isFlow(first) ? [first] : []),
      ...of("background"),
      ...of("floating"),
      ...embeds.values(),
    ],
  };
};

export interface Shown {
  contents: Fields[];
  experiences: Fields[];
  isEvent: boolean;
  requestId: string;
}
interface AnswerParts {
  /** Whether a flow or modal experience is on the page. */
  hasOverlay: () => boolean;
  onChecklists?: (answer: Fields, contents: Fields[]) => void;
  onSearch?: (answer: Fields) => void;
  show: (shown: Shown) => void;
}
interface Request {
  answer?: Fields;
  requestId: string;
  url: string | undefined;
  userId: string;
}

/** Handle the answers of the API in the order in which they matter. */
export const startAnswers = (
  hub: Hub,
  experiments: Experiments,
  parts: AnswerParts
) => {
  const { notices, signal, state } = hub;
  // The newest request comes first.
  let requests: Request[] = [];
  let turn = 0;

  const apply = (request: Request, answer: Fields, snippets: boolean) => {
    experiments.save(listOf(answer.experiments).map(fieldsOf));
    const profile = fieldsOf(answer.profile);
    if (Object.keys(profile).length > 0) {
      hub.mergeUser(profile);
    }
    if (snippets && isFields(answer.snippet_context)) {
      state.snippetContext = {
        ...state.snippetContext,
        ...answer.snippet_context,
      };
    }
    const content = listOf(answer.content).map(fieldsOf);
    const chosen =
      content.length > 0
        ? choose(content)
        : {
            contents: listOf(answer.contents).map(fieldsOf),
            experiences: listOf(answer.experiences).map(fieldsOf),
          };
    let { contents, experiences } = chosen;
    if (parts.hasOverlay()) {
      contents = contents.filter((item) => groupOf(item) !== "overlay");
      experiences = experiences.filter((item) => groupOf(item) !== "overlay");
    }
    const isView = answer.qualification_reason === "page_view";
    if (isView && location.href !== request.url) {
      return false;
    }
    const isEvent = answer.qualification_reason === "event_trigger";
    const eligible = answer.performed_qualification ? contents : [];
    parts.show({
      contents: eligible,
      experiences,
      isEvent,
      requestId: request.requestId,
    });
    return eligible.length > 0;
  };
  /** Work through the answers, newest first, until one shows a flow. */
  const settle = (requestId: string) => {
    if (requests[0]?.requestId !== requestId) {
      return;
    }
    const waiting = requests;
    requests = [];
    let snippets = true;
    for (const request of waiting) {
      const answer = request.answer ?? {};
      const isOwn = request.userId === hub.userId();
      const first = snippets && isOwn && "snippet_context" in answer;
      if (first) {
        snippets = false;
      }
      if (apply(request, answer, first)) {
        return;
      }
    }
  };
  const handle = async (answer: Fields) => {
    turn += 1;
    const own = turn;
    const { checked } = state;
    if (
      answer.qualification_reason !== "event_trigger" &&
      !(checked?.complete && checked.url === location.href)
    ) {
      await notices.checked.next(() => state.checked?.complete === true);
    }
    if (own !== turn || signal.aborted) {
      return;
    }
    settle(String(answer.request_id));
  };

  notices.request.on(signal, ({ requestId, url, userId }) => {
    requests = [{ requestId, url, userId }, ...requests];
  });
  notices.cleared.on(signal, () => {
    requests = [];
  });
  const receive = (answer: Fields) => {
    const { request_id: id, type } = answer;
    if (type === "launchpad_kb_search") {
      parts.onSearch?.(answer);
      return;
    }
    if (!answer.timedOut) {
      const content = listOf(answer.content).map(fieldsOf);
      const contents =
        content.length > 0
          ? choose(content).contents
          : listOf(answer.contents).map(fieldsOf);
      parts.onChecklists?.(answer, parts.hasOverlay() ? [] : contents);
    }
    if (!id) {
      return;
    }
    const request = requests.find(({ requestId }) => requestId === id);
    if (request) {
      request.answer = answer;
    }
    void handle(answer);
  };
  notices.answer.on(signal, receive);
  notices.timeout.on(signal, (id) =>
    receive({ request_id: id, timedOut: true })
  );
};
