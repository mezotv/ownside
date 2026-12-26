import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { compact, fieldsOf, parseFields, textOf } from "@ownside/core/values";

import { fetchJson, jsonHeaders, origin } from "../api.js";
import { readReply } from "../replies.js";
import type { Block } from "./data.js";
import { idOf } from "./data.js";
import { blocksOf } from "./stage.js";
import type { Stage } from "./stage.js";

/** The form continues once the visitor saw where the wheel stopped. */
const celebration = 8000;
const accepted = 202;

const requestOutcome = async (stage: Stage, answers: Fields) => {
  const { form, memory, signal, tracker, view } = stage;
  const { identity, owner } = tracker;
  const contact = { ...identity.fields, ...memory.sent, ...answers };
  const response = await fetchJson(
    signal,
    `${origin}client/form-outcome-views/?company_id=${owner}`,
    {
      body: JSON.stringify({
        data: {
          attributes: {
            profile: {
              data: {
                attributes: {
                  _kx: identity.exchangeId,
                  email: contact.$email,
                  phone_number: contact.$phone_number,
                },
                type: "profile",
              },
            },
          },
          relationships: {
            "form-version": {
              data: { id: form.versionId, type: "form-version" },
            },
            "form-view": { data: { id: view.id, type: "form-view" } },
          },
          type: "form-outcome-view",
        },
      }),
      headers: {
        ...jsonHeaders("2025-01-15"),
        "Access-Control-Allow-Headers": "*",
      },
      method: "POST",
    }
  );
  const reply = parseFields(await readReply(response));
  const { coupon_code: code, outcome_view_id: viewId } = fieldsOf(
    fieldsOf(reply?.data).attributes
  );
  if (response.status !== accepted || !idOf(viewId)) {
    throw new Error("Klaviyo did not choose a result");
  }
  return { code: textOf(code), viewId: idOf(viewId) };
};

const pause = async (signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  signal.addEventListener("abort", () => resolve(null), { once: true });
  later(signal, celebration, () => resolve(null));
  await promise;
};

const play = async (
  stage: Stage,
  { id }: Block,
  replaced: readonly string[],
  answers: Fields
) => {
  const { form, games, shared, signal, view } = stage;
  const game = games.find(({ blockId }) => blockId === id);
  try {
    const { code, viewId } = await requestOutcome(stage, answers);
    for (const parent of replaced) {
      shared.outcomes.set(parent, viewId);
    }
    const chosen = form.outcomes.find((outcome) => outcome.id === viewId);
    if (code && chosen) {
      shared.codes.set(viewId, code);
    }
    void stage.report(
      code ? "receivedOutcomeViewAndCouponCode" : "receivedOutcomeView",
      {
        details: compact({
          coupon_code: code,
          current_view_id: view.id,
          outcome_view_id: viewId,
        }),
      }
    );
    game?.finish(viewId);
  } catch {
    if (!signal.aborted) {
      stage.fail();
      game?.finish();
    }
    return;
  }
  await pause(signal);
};

/** Let the server decide the game of this step. Each step plays once per page. */
export const playGames = async (stage: Stage, answers: Fields) => {
  const { form, shared, view } = stage;
  if (shared.played.has(view.id)) {
    return;
  }
  shared.played.add(view.id);
  await Promise.all(
    blocksOf(view).map(async (block) => {
      const replaced = form.replaces.get(block.id) ?? [];
      if (block.type === "SPIN_TO_WIN" && replaced.length > 0) {
        await play(stage, block, replaced, answers);
      }
    })
  );
};

/** Which part of the wheel won, for the reports. */
export const describeGame = ({ form, shared, view }: Stage) => {
  const wheel = blocksOf(view).find(({ type }) => type === "SPIN_TO_WIN");
  const last = form.views.at(-1);
  if (!wheel || !last || form.views.length < 2) {
    return;
  }
  const chosen = shared.outcomes.get(last.id);
  const { slices } = fieldsOf(wheel.data.wheelLogic);
  const slice = (Array.isArray(slices) ? slices : [])
    .map(fieldsOf)
    .find(({ childViewId }) => chosen && idOf(childViewId) === chosen);
  return compact({
    component_id: wheel.id,
    outcome_probability: slice?.probability,
    override_view_id: chosen,
  });
};
