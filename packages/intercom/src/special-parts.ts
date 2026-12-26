import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { ChatMessage, MessageAction } from "@ownside/widget/chat";

import { escapeHtml } from "./blocks.js";
import { idOf, roleOf, rowsOf } from "./data.js";
import { actionKinds } from "./parts.js";
import type { Services } from "./services.js";

const place = ["messenger", "in_conversation"] as const;
const noticeTime = 4000;
const emailPattern = /^(?=\S+$).[^@]*@.+\..+$/u;
const phonePattern = /^\+[\d\s().-]{7,}$/u;

type Channel = "email" | "sms";
export type SpecialPart = Pick<
  ChatMessage,
  "actions" | "cards" | "content" | "field"
>;
export interface SpecialHandlers {
  /** The open conversation. */
  conversation: () => Fields;
  draw: () => void;
  /** Store the email address of the visitor. */
  identify: (email: string) => Promise<string | undefined>;
  /** The visitor goes on to a ticket. */
  leave: () => void;
}

const isOnly = (part: Fields, type: string) => {
  const blocks = rowsOf(part.blocks);
  return blocks.length === 1 && blocks[0]?.type === type;
};
/** Value of a ticket attribute that the service names in English. */
const attributeOf = (ticket: Fields, name: string) => {
  const { value } = rowsOf(ticket.attributes).find(
    (item) => item.name === name
  ) ?? { value: null };
  return isPresent(value) ? idOf(value) : undefined;
};
const text = (value: string): NonNullable<ChatMessage["content"]> => ({
  type: "html",
  value: `<p>${escapeHtml(value)}</p>`,
});
/** The reason that the service gives for a refusal. */
const reasonOf = (answer: Value) => textOf(fieldsOf(answer).message);

/** Parts of a conversation that offer something else than a text. */
export const createSpecialParts = (
  { data, labels, metrics, navigate, session, signal }: Services,
  { conversation, draw, identify, leave }: SpecialHandlers
) => {
  /** Handovers that are on their way, or that failed. */
  const handovers = new Map<string, "failed" | "sending">();
  /** Offers to notify the visitor that were reported. */
  const reported = new Set<string>();
  const given: Partial<Record<Channel, string>> = {};
  let channel: Channel = "email";
  let problem: string | undefined;
  let saving = false;

  const visit = (id: string, origin?: string) =>
    navigate({
      id,
      linked: true,
      view: "conversation",
      ...(origin && { origin }),
    });
  const spawned = (id: string) =>
    visit(id, "Handover CTA spawned conversation");

  const handOver = async (part: string) => {
    const id = idOf(conversation().id);
    const known = idOf(conversation().handovered_to);
    if (known) {
      spawned(known);
      return;
    }
    if (handovers.get(part) === "sending") {
      return;
    }
    handovers.set(part, "sending");
    draw();
    const answer = await session.read(
      `/conversations/${id}/handover_cta_spawn`,
      { conversation_id: id, conversation_part_id: part }
    );
    if (signal.aborted) {
      return;
    }
    const target = idOf(
      fieldsOf(answer?.handover_cta_content).spawned_conversation_id
    );
    if (target) {
      handovers.delete(part);
      data.conversations.set(id, {
        ...data.conversations.get(id),
        handovered_to: target,
      });
      spawned(target);
      return;
    }
    handovers.set(part, "failed");
    draw();
    later(signal, noticeTime, () => {
      if (handovers.get(part) === "failed") {
        handovers.delete(part);
        draw();
      }
    });
  };
  const handover = (part: Fields): SpecialPart => {
    const state = handovers.get(idOf(part.id));
    const done = Boolean(conversation().handovered_to);
    const offer = state === "sending" ? labels.loading : labels.handover;
    return {
      actions: [
        { id: actionKinds.handover, label: done ? labels.handoverDone : offer },
      ],
      ...(state === "failed" && { content: text(labels.handoverFailed) }),
    };
  };

  const context = (part: Fields): SpecialPart => {
    const facts = fieldsOf(part.handover_context_data);
    const source = idOf(facts.source_conversation_id);
    return {
      cards: [
        {
          description: textOf(facts.reason) ?? "",
          title: labels.context,
          ...(source && {
            actions: [
              {
                id: `${actionKinds.visit}:${source}`,
                label: labels.contextOpen,
              },
            ],
          }),
        },
      ],
    };
  };
  const merged = (part: Fields): SpecialPart => {
    const event = fieldsOf(part.event_data);
    return {
      actions: [
        {
          id: `${actionKinds.visit}:${idOf(event.mergedConversationId)}:merged`,
          label: labels.viewConversation,
        },
      ],
      content: text(textOf(event.description) ?? ""),
    };
  };
  const ticket = (): SpecialPart | undefined => {
    const item = fieldsOf(conversation().ticket);
    if (!item.id) {
      return;
    }
    const status = attributeOf(item, "status");
    return {
      cards: [
        {
          actions: [
            {
              id: `${actionKinds.ticket}:${idOf(item.id)}`,
              label: labels.viewDetails,
            },
          ],
          description: [
            attributeOf(item, "title"),
            status && labels.ticketStatus(status),
          ]
            .filter(Boolean)
            .join("\n"),
          title: textOf(item.title) ?? "",
        },
      ],
    };
  };

  const hasSms = () => data.app.sms_notifications_enabled === true;
  const track = (action: string, name: string) =>
    metrics.add([action, `notification_channel_${name}`, ...place], {
      conversation_id: idOf(conversation().id),
    });
  /** Address at which the service already reaches the visitor. */
  const reachable = () => {
    const role = roleOf(data.user.role);
    if (role !== "visitor" && role !== "lead" && !given.email && !given.sms) {
      return;
    }
    const email = given.email ?? textOf(data.user.anonymous_email);
    const phone = given.sms ?? textOf(data.user.phone_number);
    if (email) {
      return `${labels.notifiedByEmail} ${email}`;
    }
    return phone ? `${labels.notifiedBySms} ${phone}` : undefined;
  };
  const notifications = (part: Fields): SpecialPart => {
    const known = reachable();
    if (known) {
      return { content: text(known) };
    }
    const id = idOf(part.id);
    if (!reported.has(id)) {
      reported.add(id);
      const names = hasSms()
        ? ["options", "email", "sms"]
        : ["email_collector"];
      for (const name of names) {
        track("received", name);
      }
    }
    const byEmail = channel === "email";
    const choices: [Channel, string][] = hasSms()
      ? [
          ["email", labels.email],
          ["sms", labels.sms],
        ]
      : [];
    return {
      actions: choices.map(([name, label]) => ({
        id: `${actionKinds.channel}:${name}`,
        label,
        selected: name === channel,
      })),
      content: text(labels.getNotified),
      field: {
        name: byEmail ? "email" : "phone",
        placeholder: byEmail ? labels.email : labels.phone,
        submitLabel: saving ? labels.loading : labels.submit,
        type: byEmail ? "email" : "tel",
        ...(problem && { error: problem }),
      },
    };
  };
  const savePhone = async (phone: string) => {
    saving = true;
    draw();
    const answer = await quietly(
      session.send(
        `/apps/${session.appId}/notification_channels/phone_number`,
        {
          phone_number: phone,
        }
      )
    );
    saving = false;
    if (answer?.ok) {
      given.sms = phone;
    } else {
      problem = reasonOf(answer?.value) ?? labels.invalidPhone;
    }
    if (!signal.aborted) {
      draw();
    }
  };

  const drawers = new Map<string, (part: Fields) => SpecialPart>([
    ["handover_context", context],
    ["handover_cta", handover],
    ["merged_primary_conversation", merged],
  ]);

  return {
    /** Handle a button of such a part. Other buttons give false. */
    act(part: Fields, { id }: MessageAction) {
      const [kind, value = "", detail = ""] = id.split(":");
      if (kind === actionKinds.handover) {
        void handOver(idOf(part.id));
      } else if (kind === actionKinds.visit) {
        visit(value, detail ? "Link to merged conversation" : undefined);
      } else if (kind === actionKinds.ticket) {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        metrics.add(["clicked", "link", ...place], {
          conversation_id: conversation().id,
          comment_id: part.id,
          url: `/messages/tickets/${value}`,
          partType: "ticketCard",
        });
        leave();
        navigate({ id: value, linked: true, view: "ticket" });
      } else if (kind === actionKinds.channel) {
        channel = value === "sms" ? "sms" : "email";
        problem = undefined;
        track("started", channel);
        draw();
      } else {
        return false;
      }
      return true;
    },
    /** Take the address that the visitor entered. Other fields give false. */
    answer(part: Fields, value: string) {
      if (!isOnly(part, "notificationChannelsCard")) {
        return false;
      }
      const byEmail = channel === "email";
      if (saving || !value) {
        return true;
      }
      if (!(byEmail ? emailPattern : phonePattern).test(value)) {
        problem = byEmail ? labels.invalidEmail : labels.invalidPhone;
        draw();
        return true;
      }
      problem = undefined;
      if (byEmail) {
        track("completed", hasSms() ? "email" : "email_collector");
        given.email = value;
        void identify(value);
        draw();
      } else {
        track("completed", "sms");
        void savePhone(value.replaceAll(/[^\d+]/gu, ""));
      }
      return true;
    },
    draw(part: Fields): SpecialPart | undefined {
      const drawer = drawers.get(textOf(part.part_type) ?? "");
      if (drawer) {
        return drawer(part);
      }
      if (isOnly(part, "notificationChannelsCard")) {
        return notifications(part);
      }
      return isOnly(part, "ticket") ? ticket() : undefined;
    },
  };
};
