import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import type { FeedParts } from "./feed-actions.js";
import { createBadges } from "./feed-badge.js";
import { collectBells } from "./feed-bell.js";
import { notificationIn } from "./feed-model.js";
import type { FeedNotification } from "./feed-model.js";
import { createPanel } from "./feed-panel.js";
import { addFont, addPageStyles, feedSheets } from "./feed-styles.js";
import { personalize, templateProperties } from "./feed-template.js";
import { klaviyoId } from "./klaviyo.js";

const hostId = "wisepops-feed";
const pushTimeout = 2000;
const isPush = ({ content }: FeedNotification) =>
  content.kind === "push_prompt";

interface Parts extends FeedParts {
  /** Load the font of the feed from Google Fonts. */
  fonts: boolean;
  nonce?: string | undefined;
  pageviews: () => number;
  properties: () => Fields;
}

/** The notification feed: bells, badges and the panel that they open. */
export const createFeed = ({
  fonts,
  nonce,
  pageviews,
  properties,
  scope: parent,
  ...parts
}: Parts) => {
  const { push, reports, settings } = parts;
  const scope = createScope();
  const release = parent.add(scope.dispose);
  scope.add(addPageStyles(settings, nonce));
  const bells = collectBells(scope, settings);
  let latest = 0;
  const mount = () => {
    reports.ready();
    const badges = createBadges({ bells, pageviews, reports, scope, settings });
    if (fonts) {
      scope.add(addFont(settings));
    }
    const host = document.createElement("div");
    host.id = hostId;
    // A page can have a rule that hides empty elements.
    host.append("\u200B");
    document.body.append(host);
    scope.add(() => host.remove());
    const root = host.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = feedSheets(settings);
    const panel = createPanel({ ...parts, badges, bells, scope });
    const frame = document.createElement("div");
    frame.append(panel.panel);
    root.append(frame);
    return { badges, panel };
  };
  const mounted = bells.length ? mount() : undefined;
  /** Web push needs a service worker, which can take a moment. */
  const withPush = async (notifications: FeedNotification[]) => {
    if (!notifications.some(isPush)) {
      return notifications;
    }
    const waited = Promise.withResolvers<boolean>();
    const cancel = scope.timeout(() => waited.resolve(true), pushTimeout);
    const available = await Promise.race([push.available(), waited.promise]);
    cancel();
    return available
      ? notifications
      : notifications.filter((notification) => !isPush(notification));
  };
  return {
    destroy: release,
    /** Show what the service returned for this page view. */
    async update(answer: Fields[]) {
      latest += 1;
      const turn = latest;
      const values = templateProperties(properties(), klaviyoId());
      const all = answer.flatMap((item) => {
        const context = fieldsOf(item.context);
        return notificationIn(personalize(item, { ...values, ...context }));
      });
      const kept = await withPush(all);
      if (turn !== latest || !scope.active || !mounted) {
        return;
      }
      const shown = kept.filter(
        (notification) => !isPush(notification) || push.shouldPrompt()
      );
      reports.loaded(shown);
      mounted.panel.update(shown);
      mounted.badges.show(shown);
    },
  };
};
export type Feed = ReturnType<typeof createFeed>;
