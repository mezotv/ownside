import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Context } from "../context.js";
import type { Events } from "../events.js";
import { watchAudience } from "./audience.js";
import type { AudienceParts } from "./audience.js";
import type { Memory } from "./memory.js";
import { fixPictures } from "./service.js";

export interface Campaign {
  id: string;
  settings: Fields;
}
interface CampaignKind {
  /** Starts the names of the events. */
  eventName: string;
  /** Names the ID in the events. */
  idName: string;
  /** Names the group in the browser's storage. */
  name: string;
  namespace: string;
  settingsName: string;
}
export const kinds = {
  announcements: {
    eventName: "Announcement",
    idName: "announcementId",
    name: "announcements",
    namespace: "announcements",
    settingsName: "announcements",
  },
  invites: {
    eventName: "Auto Invite",
    idName: "inviteId",
    name: "autoInvites",
    namespace: "auto-invites",
    settingsName: "invites",
  },
  surveys: {
    eventName: "Survey",
    idName: "surveyId",
    name: "surveys",
    namespace: "surveys",
    settingsName: "surveys",
  },
} satisfies Record<string, CampaignKind>;

export interface CampaignParts extends AudienceParts {
  events: Events;
  memory: Memory;
  onChange: () => void;
}
interface Dismissed {
  dismissedAt: string;
  id: string;
}

const entry = ({ id }: Campaign): Dismissed => ({
  dismissedAt: new Date().toISOString(),
  id,
});

/** Announcements, invites or surveys: which one to show, and which are dismissed. */
export const createCampaigns = (
  context: Context,
  { events, memory, onChange, ...parts }: CampaignParts,
  { eventName, idName, name, namespace, settingsName }: CampaignKind
) => {
  const items = listOf(fixPictures(context.settings.get(settingsName)))
    .filter(isFields)
    .flatMap((item): (Campaign & { type?: string | undefined })[] => {
      const id = textOf(item.id);
      return id
        ? [{ id, settings: fieldsOf(item.settings), type: textOf(item.type) }]
        : [];
    });
  const triggered = new Set<string>();
  const dismissed: Dismissed[] = listOf(memory.getIn(name, "dismissed"))
    .filter(isFields)
    .map(({ dismissedAt, id }) => ({
      dismissedAt: String(dismissedAt),
      id: String(id),
    }));
  let isSeen = false;

  const track = (action: string, { id }: Campaign, meta: Fields = {}) => {
    events.track(
      `${eventName} ${action}`,
      { ...meta, [idName]: id },
      { namespace }
    );
  };
  const remember = (list: readonly Dismissed[]) =>
    memory.setIn(
      name,
      "dismissed",
      list.map((item) => ({ ...item }))
    );
  const dismiss = (item: Campaign) => {
    dismissed.push(entry(item));
    remember(dismissed);
    isSeen = true;
    onChange();
  };
  for (const item of items) {
    if (isPresent(item.settings.audience)) {
      watchAudience(context, parts, fieldsOf(item.settings.audience), () => {
        triggered.add(item.id);
        onChange();
      });
    }
  }
  return {
    /** One per page. The first that fits the audience wins. */
    active: () =>
      isSeen
        ? undefined
        : items.find(
            ({ id }) =>
              triggered.has(id) && !dismissed.some((known) => known.id === id)
          ),
    /** Show nothing more of this kind on this page. */
    close() {
      isSeen = true;
      onChange();
    },
    dismiss,
    dismissed: () =>
      dismissed.flatMap(({ dismissedAt, id }) => {
        const item = items.find((known) => known.id === id);
        return item ? [{ ...item, dismissedAt }] : [];
      }),
    /** The visitor closed it, so report that too. */
    refuse(item: Campaign) {
      track("Dismissed", item);
      dismiss(item);
    },
    /** Do not show it on the next page, but keep it open on this one. */
    settle(item: Campaign) {
      remember([...dismissed, entry(item)]);
    },
    track,
  };
};
export type Campaigns = ReturnType<typeof createCampaigns>;
