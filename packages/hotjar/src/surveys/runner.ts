import { later } from "@ownside/core/client";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createIdList } from "../cookies.js";
import { names } from "../names.js";
import type { TargetingRule } from "../settings.js";
import { createTargeting, matchUrl } from "../targeting.js";
import { showWhenDue } from "./conditions.js";
import type { SurveyContext } from "./context.js";
import { showInvitation } from "./invitation.js";
import { isExternal, readCandidate, readPoll } from "./model.js";
import type { Candidate, DisplayType, Poll } from "./model.js";
import { whenPlaced } from "./placement.js";
import { showSurvey } from "./view.js";

const embedMark = "data-hj-embedded-survey-id";

interface Host extends Window {
  /** Pages with an embedded survey can define this function. */
  hjRenderCallback?: (survey: { background: string | undefined }) => void;
}
interface Match {
  created: number;
  key: string;
  isQuiet: boolean;
  show: (lifetime: AbortSignal) => void;
}
interface Inline {
  lifetime: AbortController;
  rules: readonly TargetingRule[];
}

/** Hotjar derives a stable number between 0 and 1 from the visitor ID. */
export const visitorShare = (visitorId: string) =>
  (Number.parseInt(visitorId.slice(-10), 16) + 1) / 2 ** 40;

const findEmbed = (polls: readonly Fields[]) => {
  const container = document.querySelector<HTMLElement>(
    "._hj-survey-embed-container"
  );
  const uuid = container?.dataset.surveyId;
  for (const raw of polls) {
    const candidate = readCandidate(raw);
    const { display } = candidate;
    if (container && display && isExternal(display) && raw.uuid === uuid) {
      return { candidate, container, display };
    }
  }
};

/** Choose the survey or invitation for each page view. Inline surveys all appear. */
export const createSurveys = (context: SurveyContext) => {
  const { attributes, done, signal, signals, site, visitorId } = context;
  const targeting = createTargeting(signals, attributes.get);
  const closedInvitations = createIdList(names.closed);
  const share = visitorShare(visitorId) * 100;
  const inline = new Map<string, Inline>();
  let matches: Match[] = [];
  let inlineMatches: (() => void)[] = [];
  let settled = false;
  let active:
    | { interacted: boolean; key: string; lifetime: AbortController }
    | undefined;

  const removeActive = () => {
    active?.lifetime.abort();
    active = undefined;
  };
  const setActive = ({ key, show }: Match) => {
    if (active?.key !== key) {
      const replaces = active !== undefined;
      removeActive();
      const lifetime = new AbortController();
      const ends = AbortSignal.any([signal, lifetime.signal]);
      active = { interacted: false, key, lifetime };
      if (replaces) {
        // Inline surveys of the new page appear first.
        later(ends, 1, () => show(ends));
      } else {
        show(ends);
      }
    }
  };
  const add = (match: Match) => {
    if (settled) {
      setActive(match);
    } else {
      matches.push(match);
    }
  };
  const isIncluded = ({ percentage }: Candidate) =>
    percentage === undefined || share <= percentage;

  const render = (
    lifetime: AbortSignal,
    key: string,
    poll: Poll,
    parent: Element
  ) =>
    showSurvey(lifetime, poll, context, {
      onClose() {
        if (active?.key === key) {
          removeActive();
        }
      },
      onInteract() {
        if (active?.key === key) {
          active.interacted = true;
        }
      },
      parent,
    });
  const showInline = (candidate: Candidate) => {
    const { id, raw, rules } = candidate;
    inline.get(id)?.lifetime.abort();
    const lifetime = new AbortController();
    inline.set(id, {
      lifetime,
      rules: rules.filter(({ component }) => component === "url"),
    });
    const poll = readPoll(raw, "inline");
    const ends = AbortSignal.any([signal, lifetime.signal]);
    if (poll.parent) {
      whenPlaced(ends, poll.parent, (parent) => {
        render(ends, `poll ${id}`, poll, parent);
      });
    }
  };
  const addPoll = (candidate: Candidate, display: DisplayType) => {
    const { created, id, raw } = candidate;
    const key = `poll ${id}`;
    const continues = active?.key === key && active.interacted;
    if (
      !isIncluded(candidate) ||
      (done.has(id) && raw.persist_condition !== "always" && !continues)
    ) {
      return;
    }
    if (display === "inline") {
      const show = () => showInline(candidate);
      if (settled) {
        show();
      } else {
        inlineMatches.push(show);
      }
      return;
    }
    add({
      created,
      isQuiet: display === "button" || display === "bubble",
      key,
      show(lifetime) {
        showWhenDue(lifetime, candidate, () => {
          render(lifetime, key, readPoll(raw, display), document.body);
        });
      },
    });
  };

  const showEmbed = (
    lifetime: AbortSignal,
    { candidate, container, display }: NonNullable<ReturnType<typeof findEmbed>>
  ) => {
    const { id, raw } = candidate;
    if (container.getAttribute(embedMark) === id) {
      return;
    }
    container.setAttribute(embedMark, id);
    lifetime.addEventListener(
      "abort",
      () => container.removeAttribute(embedMark),
      { once: true }
    );
    const poll = readPoll(raw, display);
    const isCard = display !== "mobile_popover";
    if (isCard) {
      poll.skin = "light";
      poll.background = "#ffffff";
    }
    poll.submitted = done.has(id) && poll.persist !== "always";
    render(lifetime, `poll ${id}`, poll, container);
    if (isCard) {
      const host: Host = window;
      host.hjRenderCallback?.({ background: textOf(raw.background) });
    }
  };
  const addInvitation = (candidate: Candidate) => {
    const { created, id, raw } = candidate;
    const key = `survey ${id}`;
    if (closedInvitations.has(id) || !isIncluded(candidate)) {
      return;
    }
    add({
      created,
      isQuiet: false,
      key,
      show(lifetime) {
        showWhenDue(lifetime, candidate, () => {
          showInvitation(lifetime, raw, context, () => {
            closedInvitations.add(id);
            if (active?.key === key) {
              removeActive();
            }
          });
        });
      },
    });
  };

  const matchAll = (
    raws: readonly Fields[],
    url: string,
    onMatch: (candidate: Candidate) => void
  ) => {
    for (const raw of raws) {
      const candidate = readCandidate(raw);
      targeting.match(candidate, url, () => onMatch(candidate));
    }
  };
  const showBest = () => {
    const [first, ...rest] = matches;
    let best = first;
    for (const match of rest) {
      if (
        best &&
        (match.isQuiet === best.isQuiet
          ? match.created > best.created
          : best.isQuiet)
      ) {
        best = match;
      }
    }
    if (best) {
      setActive(best);
    } else {
      removeActive();
    }
    settled = true;
  };
  const showAllInline = () => {
    for (const [id, { lifetime, rules }] of inline) {
      if (!matchUrl(rules, location.href)) {
        lifetime.abort();
        inline.delete(id);
      }
    }
    for (const show of inlineMatches) {
      show();
    }
    inlineMatches = [];
  };

  signal.addEventListener("abort", targeting.stop, { once: true });
  return {
    /** Decide again what the current page shows. */
    run(url: string) {
      targeting.stop();
      matches = [];
      inlineMatches = [];
      settled = false;
      const embed = findEmbed(site.polls);
      if (embed) {
        const { candidate, display } = embed;
        if (display === "external_link" || isIncluded(candidate)) {
          add({
            created: candidate.created,
            isQuiet: false,
            key: `poll ${candidate.id}`,
            show: (lifetime) => showEmbed(lifetime, embed),
          });
        }
      } else {
        matchAll(site.polls, url, (candidate) => {
          if (candidate.display && !isExternal(candidate.display)) {
            addPoll(candidate, candidate.display);
          }
        });
      }
      const invited = site.polls.filter(
        (raw) => raw.invite_enabled && raw.display_type === "external_link"
      );
      matchAll([...site.surveys, ...invited], url, addInvitation);
      showBest();
      showAllInline();
    },
  };
};
