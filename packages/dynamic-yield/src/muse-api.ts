import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { readJson } from "./replies.js";
import type { Runtime } from "./runtime.js";
import type { PageContext } from "./site.js";

export const generalError = "Something went wrong, please try again...";
const usualHost = "https://muse.dynamicyield.com";

export interface MuseWidget {
  slots: MuseSlot[];
  title: string;
}
export interface MuseSlot {
  item: Fields;
  strategy: Value;
}
export interface MuseAnswer {
  /** HTML that the assistant wrote. */
  assistant: string;
  isSupport: boolean;
  widgets: MuseWidget[];
}
export type MuseReply = { answer: MuseAnswer } | { problem: string };
export interface SimilarQuery {
  /** The picture of a visual search, as base64. */
  image?: string | undefined;
  name?: string | undefined;
  sku?: string | undefined;
}

export const readSlots = (value: Value) =>
  listOf(value).map((entry): MuseSlot => {
    const { item, strId } = fieldsOf(entry);
    return { item: fieldsOf(item), strategy: strId };
  });
const readAnswer = (value: Value): MuseAnswer => {
  const { assistant, recommend_widgets, support } = fieldsOf(value);
  return {
    assistant: textOf(assistant) ?? "",
    isSupport: Boolean(support),
    widgets: listOf(recommend_widgets).map((widget) => {
      const { slots, title } = fieldsOf(widget);
      return { slots: readSlots(slots), title: textOf(title) ?? "" };
    }),
  };
};

/** Ask Dynamic Yield's assistant. */
export const createMuseApi = (
  { data, hosts, section, signal, state, visitor }: Runtime,
  given: Fields,
  context: PageContext | undefined
) => {
  const [widgetId, widget] = Object.entries(fieldsOf(data.rcom?.widgets)).find(
    ([, item]) => fieldsOf(item).widgetType === "shopping_muse"
  ) ?? [undefined, {}];
  const { feedId, rules } = fieldsOf(widget);
  let history: { content: Value; role: string }[] = [];

  const about = () => ({
    ctx: context && { ...context },
    ctx_type: given.ctxType ?? context?.type,
    feed_id: feedId,
    geoLocation: {
      geoCode: given.geoCode ?? state.geoCode,
      geoRegionCode: given.geoRegionCode ?? state.geoRegionCode,
    },
    rules: listOf(rules).map((rule) => {
      const { id, isContextAware, slots, type } = fieldsOf(rule);
      return { id, isContextAware, slots, type };
    }),
    widget_id: widgetId,
  });
  const post = async (path: string, body: Fields) => {
    const dyid = String(given.dyid ?? visitor());
    const response = await fetch(
      `${hosts.museServerExternalHost || usualHost}/v1/muse/${path}?section_id=${section}`,
      {
        body: JSON.stringify(body),
        headers: {
          "Content-Type": "application/json",
          ...(dyid ? { Dyid: dyid } : undefined),
        },
        method: "POST",
        signal,
      }
    );
    return response;
  };

  return {
    /** Ask a question. The assistant sees the whole conversation. */
    async ask(question: string): Promise<MuseReply> {
      history = [...history, { content: question, role: "user" }];
      try {
        const response = await post("completion", {
          chat: history,
          ...about(),
        });
        const body = await readJson(response, signal);
        const { chat, description } = fieldsOf(body);
        if (!response.ok) {
          history = history.slice(0, -1);
          return {
            problem:
              response.status !== 429 && isText(description)
                ? description
                : generalError,
          };
        }
        history = [
          ...history,
          { content: fieldsOf(chat).raw_content, role: "assistant" },
        ];
        return { answer: readAnswer(chat) };
      } catch {
        return { problem: generalError };
      }
    },
    feedId,
    forget() {
      history = [];
    },
    async similar({ image, name, sku }: SimilarQuery): Promise<MuseReply> {
      try {
        const response = await post("similar", {
          ...about(),
          image_base64: image,
          product_name: name,
          section_id: section,
          sku,
        });
        if (!response.ok) {
          return { problem: generalError };
        }
        const body = await readJson(response, signal);
        return { answer: readAnswer(fieldsOf(body).chat) };
      } catch {
        return { problem: generalError };
      }
    },
    widgetId,
  };
};
export type MuseApi = ReturnType<typeof createMuseApi>;
