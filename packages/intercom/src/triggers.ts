import { quietly } from "@ownside/core/async";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, remember } from "./data.js";
import { findElement } from "./page.js";
import { openConversationOf } from "./refused.js";
import type { Services } from "./services.js";

const origin = "Messenger triggers post actions";

interface Attached {
  node: Element | null;
  release: () => void;
}

/** Start workflows from page elements that the workspace selected. */
export const createTriggers = (services: Services, openLoading: () => void) => {
  const { data, navigate, session, signal } = services;
  const attached = new Map<string, Attached>();

  const fire = async (id: string, options: Fields = {}, preAction = "") => {
    const waits = preAction === "open-messenger-loading-view";
    if (waits) {
      openLoading();
    }
    const giveUp = () => {
      if (waits && !signal.aborted) {
        navigate({ view: "home" });
      }
    };
    const answer = await quietly(
      session.send(`/triggers/${id}/fire`, {
        client_assigned_uuid: crypto.randomUUID(),
        ...(options.skillId
          ? { fin_skill_id: idOf(options.skillId) }
          : undefined),
      })
    );
    if (answer && !answer.ok) {
      const known = await openConversationOf(
        services,
        "open_conversation_on_refused_trigger",
        answer
      );
      if (known && !signal.aborted) {
        navigate({ id: known, origin, view: "conversation" });
      } else {
        giveUp();
      }
      return;
    }
    const { action, data: content } = fieldsOf(answer?.value);
    if (action === "show-conversation" && !signal.aborted) {
      const conversation = remember(data, content);
      if (conversation) {
        navigate({ id: conversation, origin, view: "conversation" });
      }
      return conversation;
    }
    giveUp();
  };
  const detach = (id: string) => {
    attached.get(id)?.release();
    attached.delete(id);
  };
  const attach = (trigger: Fields) => {
    const id = idOf(trigger.id);
    detach(id);
    const node = findElement(textOf(trigger.selector) ?? "");
    const listening = new AbortController();
    node?.addEventListener(
      textOf(trigger.event) ?? "click",
      () => {
        void fire(id, {}, textOf(trigger.messenger_pre_action));
      },
      { signal: AbortSignal.any([signal, listening.signal]) }
    );
    attached.set(id, { node, release: () => listening.abort() });
  };
  return {
    attach,
    detach,
    fire,
    /** Attach again when the page replaced the element. */
    refresh(trigger: Fields) {
      const { node } = attached.get(idOf(trigger.id)) ?? {};
      if (!node?.isConnected) {
        attach(trigger);
      }
    },
  };
};
