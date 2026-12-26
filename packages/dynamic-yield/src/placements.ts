import { listOf, parseValue, isFields, fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Campaigns } from "./campaigns.js";
import type { Parameters } from "./parameters.js";
import type { RecommendationOptions } from "./recommendation-requests.js";
import type {
  RecommendationTarget,
  Recommendations,
} from "./recommendations.js";
import type { Renderer } from "./render.js";
import type { Runtime } from "./runtime.js";
import type { Campaign, Identifier } from "./site.js";

/** Where and how the page wants a campaign. */
export interface TagRequest {
  afterRenderCallback?: () => void;
  /** Put the content into the page itself instead of an iframe. */
  inline?: boolean;
  /** PlacementAnswer with `soProps`, as old pages expect. */
  returnVar?: boolean;
  /** The id of an element, or a selector with `useQuerySelector`. */
  target?: HTMLElement | string;
  useQuerySelector?: boolean;
}

export interface PlacementAnswer {
  code: number;
  ex?: Error | string;
  msg: string;
  placement?: Identifier;
  soProps?: Fields;
  tag?: number;
}

/** The campaign or widget that a placement of the page belongs to. */
const ownerOf = (
  entries: Record<string, Campaign> | Fields | undefined,
  placement: Identifier
) =>
  Object.entries(entries ?? {}).find(([, item]) =>
    listOf(fieldsOf(item).placements).map(String).includes(String(placement))
  )?.[0];

/** Campaigns that the page itself puts somewhere. */
export const createPlacements = (
  { data, hooks }: Runtime,
  {
    campaigns,
    parameters,
    recommendations,
    renderer,
  }: {
    campaigns: Campaigns;
    parameters: Parameters;
    recommendations: Recommendations;
    renderer: Renderer;
  }
) => {
  const numberOf = (name: Identifier) => Number(campaigns.findId(name));
  const smartObject = (
    name: Identifier,
    given: TagRequest | string = {}
  ): PlacementAnswer => {
    const settings: TagRequest =
      given instanceof Object ? given : fieldsOf(parseValue(given));
    const tag = numberOf(name);
    const { returnVar, ...options } = settings;
    try {
      const found = campaigns.showTag(name, {
        ...options,
        // Campaigns with their own place use their own default.
        inline: options.inline,
      });
      if (!found) {
        return { code: 0, msg: `Smart Tag ${tag} not found`, tag };
      }
      return {
        code: 1,
        msg: `executing make Smart Tag on tag ${tag}`,
        tag,
        ...(returnVar ? { soProps: {} } : undefined),
      };
    } catch (error) {
      hooks.onError?.(`campaign ${tag}`, String(error));
      return {
        code: 0,
        ex: error instanceof Error ? error : new Error(String(error)),
        msg: `error while executing make Smart Tag on tag ${tag}`,
        tag,
      };
    }
  };
  const drawWidget = (id: Identifier, options: RecommendationTarget) => {
    void (async () => {
      try {
        await recommendations.draw(id, options);
      } catch (error) {
        hooks.onError?.("recommendations", String(error));
      }
    })();
  };

  return {
    /** Send the clicks of a campaign through another address. */
    addRedirect(name: Identifier, address: string) {
      renderer.addRedirect(campaigns.findId(name), address);
      for (const kind of ["html", "css", "js"] as const) {
        parameters.setRemote(kind, "rdclick", address);
        parameters.setRemote(kind, "dy_rdclick", address);
      }
    },
    dynamicContent: (name: Identifier, options: TagRequest) =>
      smartObject(name, {
        ...options,
        inline: options.inline ?? true,
        useQuerySelector: true,
      }),
    recommendationWidget: drawWidget,
    recommendationWidgetData(
      id: Identifier,
      options: RecommendationOptions,
      done: (error: Error | null, data: Value) => void
    ) {
      if (!done) {
        return false;
      }
      void (async () => {
        let answer: Value = null;
        let failure: Error | null = null;
        try {
          answer = await recommendations.load(id, options);
        } catch (error) {
          failure = error instanceof Error ? error : new Error(String(error));
        }
        done(failure, answer);
      })();
      return true;
    },
    setRemoteParameter: parameters.setRemote,
    setRemoteParameters: parameters.setRemoteList,
    smartObject,
    /** Fill a placement with the campaign or widget that belongs to it. */
    smartPlacement(
      placement: Identifier,
      options: RecommendationTarget & TagRequest
    ): PlacementAnswer | undefined {
      const campaign = ownerOf(data.otags, placement);
      const widget = ownerOf(data.rcom?.widgets, placement);
      let problem = "";
      if (!isFields(options) || !options.target) {
        problem = "Illegal call to smartPlacement, no target is defined";
      } else if (campaign !== undefined) {
        smartObject(Number(campaign), options);
      } else if (widget === undefined) {
        problem = `Couldn't find object id for placement: ${placement}`;
      } else {
        drawWidget(Number(widget), options);
      }
      return problem
        ? {
            code: 0,
            // The original throws one of these as text and keeps it as text.
            ex:
              isFields(options) && options.target
                ? problem
                : new Error(problem),
            msg: `error while executing placement on placement id: ${placement}`,
            placement,
          }
        : undefined;
    },
    smartTag(
      name: Identifier,
      target?: HTMLElement | string,
      inline?: boolean,
      afterRender?: () => void
    ) {
      smartObject(name, {
        ...(afterRender ? { afterRenderCallback: afterRender } : undefined),
        ...(inline === undefined ? undefined : { inline }),
        ...(target === undefined ? undefined : { target }),
      });
    },
  };
};
export type Placements = ReturnType<typeof createPlacements>;
