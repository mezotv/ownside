import type { Fields } from "@ownside/core/values";

import { mergeInto } from "./data.js";
import type { Extension, PersonalizationOptions } from "./extension.js";
import { accepted } from "./options.js";
import type { Options } from "./options.js";
import type { ConfigOverrides } from "./requests.js";
import type { Runtime } from "./runtime.js";
import {
  anything,
  exactRecord,
  fallback,
  flag,
  identityMap,
  list,
  mapOf,
  oneOf,
  openRecord,
  overrides,
  required,
  text,
} from "./schema.js";

export interface SendEventOptions {
  advertising?: { handleAdvertisingData?: "auto" | "disabled" | "wait" };
  /** Free-form data, which the datastream maps. */
  data?: Fields;
  /** @deprecated Use `edgeConfigOverrides`. */
  datasetId?: string;
  decisionScopes?: string[];
  /** Send with a beacon, because the page is about to close. */
  documentUnloading?: boolean;
  edgeConfigOverrides?: ConfigOverrides;
  mergeId?: string;
  personalization?: PersonalizationOptions;
  /** Show the content that the service returns for this page. */
  renderDecisions?: boolean;
  /** The event type, such as `web.webpagedetails.pageViews`. */
  type?: string;
  /** Data in the Experience Data Model. */
  xdm?: Fields;
}
/** A response that the site's own server requested for this page. */
export interface ApplyResponseOptions {
  personalization?: PersonalizationOptions;
  renderDecisions?: boolean;
  responseBody: { handle: { payload: Fields[]; type: string }[] };
  responseHeaders?: Record<string, string>;
}

const texts = list(text, { unique: true });
const displayed = { sendDisplayEvent: true };
const eventRule = required(
  exactRecord({
    advertising: exactRecord({
      handleAdvertisingData: fallback(
        oneOf("disabled", "wait", "auto"),
        "disabled"
      ),
    }),
    data: openRecord({}),
    datasetId: text,
    decisionScopes: texts,
    documentUnloading: flag,
    edgeConfigOverrides: overrides,
    mergeId: text,
    personalization: fallback(
      openRecord({
        decisionContext: openRecord({}),
        decisionScopes: texts,
        defaultPersonalizationEnabled: flag,
        includeRenderedPropositions: fallback(flag, false),
        sendDisplayEvent: fallback(flag, true),
        surfaces: texts,
      }),
      displayed
    ),
    renderDecisions: flag,
    type: text,
    xdm: openRecord({ eventType: text, identityMap }),
  })
);
const responseRule = exactRecord({
  personalization: fallback(
    openRecord({
      decisionContext: openRecord({}),
      sendDisplayEvent: fallback(flag, true),
    }),
    displayed
  ),
  renderDecisions: flag,
  responseBody: required(
    openRecord({
      handle: required(
        list(
          required(
            openRecord({ payload: required(anything), type: required(text) })
          )
        )
      ),
    })
  ),
  responseHeaders: mapOf(required(text)),
});

/** Send events and use responses that a server received. */
export const dataCollectorExtension = (runtime: Runtime): Extension => {
  const { logger } = runtime;
  const send = async (options: SendEventOptions) => {
    const {
      data,
      datasetId,
      documentUnloading = false,
      edgeConfigOverrides,
      mergeId,
      type,
      xdm,
      ...rest
    } = options;
    const event = runtime.createEvent();
    event.unloading = documentUnloading;
    event.setXdm(xdm);
    event.setData(data);
    if (type) {
      event.mergeXdm({ eventType: type });
    }
    if (mergeId) {
      event.mergeXdm({ eventMergeId: mergeId });
    }
    let selected = edgeConfigOverrides;
    if (datasetId) {
      logger.warn(
        "The 'datasetId' option has been deprecated. Please use 'edgeConfigOverrides.com_adobe_experience_platform.datasets.event.datasetId' instead."
      );
      selected = structuredClone(edgeConfigOverrides ?? {});
      mergeInto(selected, {
        com_adobe_experience_platform: { datasets: { event: { datasetId } } },
      });
    }
    return await runtime.sendEvent(event, { ...rest, overrides: selected });
  };
  return {
    commands: {
      applyResponse: {
        documentation: "",
        rule: responseRule,
        run(options: Options) {
          const {
            personalization,
            renderDecisions = false,
            responseBody,
            responseHeaders = {},
          } = accepted<Partial<ApplyResponseOptions>>(options);
          return runtime.sendAnswer(runtime.createEvent(), {
            body: { handle: responseBody?.handle },
            headers: responseHeaders,
            personalization,
            renderDecisions,
          });
        },
      },
      sendEvent: {
        documentation: "https://adobe.ly/3GQ3Q7t",
        rule: eventRule,
        run: (options) => send(accepted<SendEventOptions>(options)),
      },
    },
    name: "DataCollector",
  };
};

export const eventMergeExtension: Extension = {
  commands: {
    createEventMergeId: {
      run: () => ({ eventMergeId: crypto.randomUUID() }),
    },
  },
  name: "EventMerge",
};
