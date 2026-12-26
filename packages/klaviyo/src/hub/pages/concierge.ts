import { later } from "@ownside/core/client";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { nextNumber } from "../../forms/ids.js";
import type { Objective } from "../concierge/guide.js";
import type { PageContext } from "../context.js";
import { box, button, heading, paragraph, plainButton } from "../parts.js";
import { noteView } from "./blocks.js";
import { input } from "./kit.js";

const pause = 200;
const most = 200;

/** A search in the words of the visitor, on the page For You. */
export const buildSearch = ({ hub, signal }: PageContext) => {
  const { events, guide, reporter, say } = hub;
  const root = box("k-contents");
  const plan = box("k-contents");
  const text = input({
    "aria-label": say("customerHub.conciergeSearch.inputLabel_Pm7Ws"),
    maxlength: most,
    placeholder: say("customerHub.conciergeSearch.placeholder_Jd3Lc"),
    type: "text",
  });
  const submit = button(say("customerHub.conciergeSearch.submit_Gz5Yt"), {
    disabled: true,
    type: "submit",
  });
  const form = element(
    "form",
    { class: "k-guide-form", role: "search" },
    text,
    submit
  );

  const drawObjective = ({ id, title }: Objective): Child =>
    element(
      "li",
      {},
      plainButton(
        [title],
        () => {
          reporter.trackSearch("Adaptive Search Clicked Objective", {
            "Objective ID": id,
          });
          events.send({ id, type: "concierge-objective" });
        },
        { className: "k-guide-pill" }
      )
    );
  const drawPlan = (objectives: Objective[]) => {
    if (objectives.length === 0) {
      plan.replaceChildren();
      return;
    }
    const id = `k-plan-${nextNumber()}`;
    plan.replaceChildren(
      box(
        "k-guide-plan",
        paragraph(
          "tiny",
          say("customerHub.conciergeSearch.planHeading_Wd4Kp"),
          { className: "k-guide-plan-head k-secondary", id }
        ),
        element(
          "ul",
          { "aria-labelledby": id, class: "k-guide-list" },
          ...objectives.map(drawObjective)
        )
      )
    );
  };
  let asked: string | undefined;
  const suggest = async (query: string) => {
    if (query === asked) {
      return;
    }
    asked = query;
    try {
      const objectives = await guide.suggest(query);
      if (!signal.aborted && query === asked) {
        drawPlan(objectives);
      }
    } catch {
      // The suggestions from before stay.
    }
  };

  let cancel: (() => void) | undefined;
  text.addEventListener("input", () => {
    submit.toggleAttribute("disabled", text.value.trim() === "");
    cancel?.();
    cancel = later(signal, pause, () => {
      void suggest(text.value.trim());
    });
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = text.value.trim();
    if (query) {
      events.send({ query, type: "concierge" });
    }
  });

  const start = async () => {
    if (!guide.isEnabled || !(await guide.admits()) || signal.aborted) {
      return;
    }
    const node = element(
      "section",
      {
        "aria-label": say("customerHub.conciergeSearch.label_Tc8Mw"),
        class: "k-guide-search",
      },
      heading(4, say("customerHub.conciergeSearch.title_Rk2Vn")),
      form,
      plan
    );
    root.append(node);
    const event = "Adaptive Search Viewed Hub Search";
    noteView({ reporter, signal }, node, event, {}, () =>
      reporter.trackSearch(event, {})
    );
    void suggest("");
  };
  void start();
  return root;
};
