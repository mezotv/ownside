import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";

import { createCore } from "./client.js";
import type { HubSpotOptions, HubSpotPage } from "./client.js";
import type { HubSpotEmbedPage } from "./embed-page.js";
import { exposeForms } from "./forms-globals.js";
import type { HubSpotFormsPage } from "./forms-globals.js";

export type { AdsOptions } from "./ads.js";
export type { AdNetwork, AdPixel } from "./ads-settings.js";
export type { AnalyticsCommand, AnalyticsEntry } from "./analytics-queue.js";
export type { BehavioralEvent } from "./analytics.js";
export type {
  CallsToAction,
  CtaEvent,
  CtaListener,
  CtaRequest,
} from "./calls-to-action.js";
export type {
  ChatEvent,
  ChatListener,
  ChatSettings,
  Conversations,
} from "./chat-api.js";
export type { CollectedFormsOptions } from "./collected-forms.js";
export type {
  HubSpotEmbed,
  HubSpotEmbedPage,
  HubSpotEmbeds,
} from "./embed-page.js";
export type { CaptchaHook, CaptchaRequest } from "./forms-form.js";
export type { HubSpotFormsPage } from "./forms-globals.js";
export type { FormRegistry, HubSpotForm } from "./forms-handle.js";
export type { FormEvents, FormOptions, FormStyle } from "./forms-options.js";
export type { FormsSettings } from "./forms.js";
export type { HubSpotOptions } from "./client.js";
export type { ConsentChoice } from "./privacy-consent.js";
export type { PrivacyCommand } from "./privacy.js";
export type { Surveys } from "./surveys.js";

export type HubSpotClient = ReturnType<typeof createCore>["client"];

/** Create a client that keeps HubSpot's queues to itself. */
export const createHubSpot = (options: HubSpotOptions): HubSpotClient =>
  createCore(options, {}).client;

const marks = [
  "_hspb_loaded",
  "_hspb_ran",
  "_hstc_loaded",
  "_hstc_ran",
] as const;
const owned = [
  "__hsIdentityTrace",
  "__hsInitialUrl",
  "__hsPixelLog",
  "__hsReferrer",
  "__hsSeedRecovery",
  "__hsUserToken",
  "_hsp",
  "_hsq",
] as const;

const registry = installations<Window, HubSpotClient>();

/** Take over the queues and globals of HubSpot's tracking code. */
export const installHubSpot = (options: HubSpotOptions): HubSpotClient =>
  installOnce(registry, window, () => {
    const page: HubSpotPage & Window = window;
    const added = owned.filter((name) => page[name] === undefined);
    const { client, embeds, privacy, signal } = createCore(options, page);
    if (embeds) {
      const host: HubSpotEmbedPage & HubSpotFormsPage & Window = window;
      exposeForms(host, embeds, signal);
      embeds.newer.expose(host, signal);
    }
    const restore = [
      exposeGlobal(page, "hsCookieBanner", privacy.metrics),
      // HubSpot's own scripts do nothing on a page with these marks.
      ...marks.map((name) => exposeGlobal(page, name, true)),
    ];
    const { dispose } = client;
    return {
      ...client,
      dispose() {
        dispose();
        for (const undo of restore) {
          undo();
        }
        for (const name of added) {
          Reflect.deleteProperty(page, name);
        }
      },
    };
  });
