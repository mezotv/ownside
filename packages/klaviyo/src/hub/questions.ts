import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import { idOf } from "../forms/data.js";
import type { HubClient } from "./client.js";
import type { Hub } from "./context.js";
import type { HubSettings } from "./settings.js";
import { previewToken } from "./visitor.js";

/** A question that customers often ask, with the answer of the merchant. */
export interface Question {
  answer: string;
  id: string;
  name: string;
  question: string;
  url: string;
}
const chatSource = "faq";

/** The questions as the service sends them. The page itself shows only some of them. */
export const readQuestions = (
  client: HubClient,
  isForPage: boolean
): Promise<Value> => {
  const { account } = client;
  const token = previewToken();
  const only = isForPage ? { show_in_app_block: "true" } : {};
  return token
    ? client.ask(`customer-hub/preview/faqs/${account}`, {
        search: { preview_token: token, ...only },
      })
    : client.ask("faqs", {
        search: { company_id: account, ...only },
        service: "public",
      });
};

/** The questions in the language of the visitor, as far as the merchant wrote them. */
export const listQuestions = (
  { localized }: HubSettings,
  data: Value
): Question[] =>
  listOf(fieldsOf(data).results)
    .map(fieldsOf)
    .map((item) => {
      const name = textOf(item.name) ?? "";
      const own = fieldsOf(fieldsOf(localized.faq)[name]);
      const pick = (part: string) =>
        textOf(own[part]) || (textOf(item[part]) ?? "");
      return {
        answer: pick("answer"),
        id: idOf(item.id),
        name,
        question: pick("question"),
        url: pick("url"),
      };
    });

export const noteQuestion = (
  { reporter }: Hub,
  { id, name }: Question,
  place: "FAQ" | "FAQ Widget"
) =>
  reporter.track("Customer Hub Clicked FAQ", {
    "FAQ ID": id,
    "FAQ Name": name,
    "FAQ Source": place,
  });

/** Send a question of the merchant's list to the chat. */
export const askInChat = ({ chat }: Hub, faq: Fields) =>
  chat.send({
    content: textOf(faq.question) ?? "",
    context: { faq: { id: faq.id }, source: chatSource },
  });
