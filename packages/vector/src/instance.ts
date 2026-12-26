import { quietly } from "@ownside/core/async";

import {
  observeDrift,
  readExperiments,
  savedExperiment,
} from "./experiments.js";
import type { DriftHost } from "./experiments.js";
import type { FormDetails } from "./forms.js";
import { observeForms } from "./forms.js";
import { observeHubSpot } from "./hubspot-forms.js";
import type { HubSpotHost } from "./hubspot-forms.js";
import { isObject, isText, text } from "./json.js";
import type { JsonObject } from "./json.js";
import type { Session } from "./session.js";
import { block, hubspotToken, isBlocked, pixelStore } from "./storage.js";
import {
  findVisitor,
  forgetPixel,
  isDue,
  markDone,
  pageSnapshot,
  readSettings,
} from "./visitor.js";
import type { PixelSettings } from "./visitor.js";

const identifyInterval = 300_000;

export interface CaptureOptions {
  /** Read email and name fields from forms submitted inside this element. */
  formScope?: Document | Element;
  /** Follow HubSpot form submissions and `_hsq` identify calls. */
  hubspotForms?: boolean;
  /** Report emails passed to `drift.identify`. Vector must also enable the feature. */
  driftIdentity?: boolean;
}
export interface InstanceContext {
  capture: CaptureOptions;
  emit: (name: string, detail: JsonObject) => void;
  host: DriftHost & HubSpotHost;
  onLoaded: () => void;
  onMode: (mode: PixelSettings["mode"]) => void;
  partnerId: () => string | null;
  /** Load this pixel again after the visitor has agreed. */
  reload: () => void;
  session: Session;
}

export interface InstanceState {
  externalId: string | null;
  ipInfo: JsonObject;
  userAgent: string;
  visitorId: string | null;
}

/** Only one pixel on a page follows HubSpot forms, as in Vector's own script. */
const followed = new WeakSet<Session>();

const trackingParameters = () => {
  const query = new URLSearchParams(location.search);
  const parameters: JsonObject = {};
  for (const [name, value] of query) {
    if (name.startsWith("v_t_")) {
      parameters[name.replace("v_t_", "")] = value;
    }
  }
  return { email: query.get("v_e") || null, parameters };
};

export const createInstance = (
  pixelId: string,
  instanceKey: string,
  context: InstanceContext
) => {
  const { capture, emit: publish, host, partnerId, session } = context;
  const { api, consent, recent, signal } = session;
  const store = pixelStore(pixelId);
  const settings: PixelSettings = readSettings({});
  const state: InstanceState = {
    externalId: null,
    ipInfo: {},
    userAgent: navigator.userAgent || "Unknown",
    visitorId: null,
  };
  let loading: Promise<string | null> | undefined;
  let waiting = false;
  let identifiedAt = 0;
  let activityUrl: string | undefined;
  let currentUrl: string | undefined;
  let previousUrl: string | undefined;
  let activitySequence = 0;

  const emit = (name: string, detail: JsonObject) =>
    publish(name, { ...detail, instanceKey, pixelId });
  const enrich = async (externalId: string | null, additional?: JsonObject) => {
    const { visitorId } = state;
    if (!visitorId) {
      throw new Error("Vector has no visitor to enrich");
    }
    try {
      await api.announceResolution(pixelId);
      await api.enrich(pixelId, visitorId, {
        additionalData: additional,
        externalId,
        hubspotutk: hubspotToken(store),
        partnerId: partnerId(),
        sha256: await session.resolveEmail(),
      });
      return true;
    } catch {
      return false;
    }
  };
  const update = async (externalId: string | null, additional: JsonObject) => {
    const { visitorId } = state;
    if (!visitorId) {
      return;
    }
    const body: JsonObject = { ...additional, hubspotutk: hubspotToken(store) };
    const partner = partnerId();
    if (externalId) {
      body.external_id = externalId;
    }
    if (partner) {
      body.partner_id = partner;
    }
    await api.updateVisitor(pixelId, visitorId, body);
  };
  const recordPerson = async (externalId: string | null, data: JsonObject) => {
    await (settings.useEnrichment
      ? enrich(externalId, data)
      : update(externalId, data));
  };

  const reportForm = async (data: JsonObject, details: FormDetails) => {
    if (!recent.claim(details.key)) {
      return;
    }
    const { formId, formName, provider } = details;
    emit("form.submit", {
      formId,
      formName,
      form_provider: provider,
      timestamp: new Date().toISOString(),
      url: location.href,
      vectorData: data,
      visitorId: state.visitorId,
    });
    if (!(await consent.identificationAllowed())) {
      recent.release(details.key);
      return;
    }
    try {
      await recordPerson(isText(data.email) ? data.email : null, data);
    } catch (error) {
      emit("form.error", {
        error: error instanceof Error ? error.message : String(error),
        formId,
      });
    }
  };

  const observe = () => {
    const experiments = readExperiments(store);
    const listening = settings.forms === "on" || settings.forms === "us_only";
    const { driftIdentity, formScope, hubspotForms } = capture;
    if (driftIdentity && experiments.has("drft")) {
      observeDrift(signal, host, async (traits) => {
        if (await consent.identificationAllowed()) {
          await quietly(
            recordPerson(text(traits.email), { ...traits, drift: true })
          );
        }
      });
    }
    if (settings.forms === "off") {
      return;
    }
    if (
      hubspotForms &&
      !followed.has(session) &&
      (listening || experiments.has("hspt") || savedExperiment(store, "hspt"))
    ) {
      followed.add(session);
      observeHubSpot(signal, host, reportForm, (formId, data) =>
        emit("form.submit", {
          formId,
          formName: formId,
          form_provider: "hubspot",
          hubspotSubmitOnly: true,
          timestamp: new Date().toISOString(),
          url: location.href,
          vectorData: data,
          visitorId: state.visitorId,
        })
      );
    }
    if (listening && formScope) {
      observeForms(signal, formScope, reportForm);
    }
  };

  const matchVisitor = async (visitorId: string) => {
    if (!settings.forceIdentity && !isDue(store, "synced_at")) {
      return;
    }
    api.syncGraph(pixelId, visitorId);
    try {
      await api.announceResolution(pixelId);
      const sha256 = await session.resolveEmail();
      if (sha256) {
        await api.enrich(pixelId, visitorId, {
          hubspotutk: hubspotToken(store),
          partnerId: partnerId(),
          sha256,
        });
      }
    } catch {
      // A failed match also counts, as in Vector's own script.
    }
    signal.throwIfAborted();
    markDone(store, "synced_at");
  };
  const identifyVisitor = async (visitorId: string): Promise<void> => {
    if (!(await consent.identificationAllowed())) {
      consent.whenIdentificationAllowed(instanceKey, () => {
        quietly(identifyVisitor(visitorId));
      });
      return;
    }
    const { email, parameters } = trackingParameters();
    if (!email) {
      await matchVisitor(visitorId);
    } else if (await enrich(email, parameters)) {
      markDone(store, "synced_at");
    }
  };
  const companyKey = "ip_company_lookup_at";
  const lookupCompany = async (visitorId: string): Promise<void> => {
    if (!isDue(store, companyKey)) {
      return;
    }
    if (!(await consent.companyAllowed())) {
      consent.whenCompanyAllowed(instanceKey, () => lookupCompany(visitorId));
      return;
    }
    try {
      await api.company(pixelId, visitorId, { partnerId: partnerId() });
      markDone(store, companyKey);
    } catch {
      // The lookup stays due and runs on the next page load.
    }
  };

  const sendActivity = (
    visitorId: string,
    page: ReturnType<typeof pageSnapshot>
  ) =>
    api.activity(pixelId, {
      ipInfo: state.ipInfo,
      referrer: page.referrer,
      title: page.title,
      url: page.url,
      userAgent: state.userAgent,
      visitorId,
    });

  const start = async (landing: ReturnType<typeof pageSnapshot>) => {
    const { ipInfo, isCloudProvider } = await session.readAddress();
    if (isCloudProvider) {
      return null;
    }
    state.ipInfo = isObject(ipInfo) ? ipInfo : {};
    const raw = await api.settings(pixelId);
    if (raw.tartarus) {
      return null;
    }
    Object.assign(settings, readSettings(raw));
    if (!(settings.lateIdentity && consent.managed())) {
      session.startIdentity();
    }
    const visitor = await findVisitor(
      {
        api,
        ipInfo: state.ipInfo,
        partnerId: partnerId(),
        pixelId,
        store,
        userAgent: state.userAgent,
      },
      settings
    );
    state.visitorId = visitor.id;
    context.onMode(settings.mode);
    emit(visitor.created ? "visitor.id.created" : "visitor.id.found", {
      vectorVisitorId: visitor.id,
    });
    activityUrl = visitor.visited ?? landing.url;
    activitySequence += 1;
    if (!(settings.mode === "multi" && visitor.created)) {
      const now = pageSnapshot();
      const { title } = now.url === landing.url ? now : landing;
      await sendActivity(visitor.id, { ...landing, title });
      const token = hubspotToken(store);
      if (token) {
        quietly(api.hubspotToken(pixelId, visitor.id, token));
      }
    }
    let company: Promise<void> | undefined;
    if (state.ipInfo.countryCode === "US") {
      observe();
      await identifyVisitor(visitor.id);
    } else if (settings.companyLookup && settings.outsideUs !== "dont_reveal") {
      company = lookupCompany(visitor.id);
    }
    emit("pixel.loaded", { visitorId: visitor.id });
    context.onLoaded();
    await company;
    emit("pixel.complete", { visitorId: visitor.id });
    return visitor.id;
  };
  /** Nothing is sent, stored or opened before the site's consent manager agrees. */
  const startWhenAllowed = async (landing: ReturnType<typeof pageSnapshot>) => {
    if (!consent.managed() || (await consent.identificationAllowed())) {
      return await start(landing);
    }
    waiting = true;
    consent.whenIdentificationAllowed(`${instanceKey} start`, context.reload);
    return null;
  };
  const forget = () => {
    forgetPixel(pixelId);
    state.visitorId = null;
    state.externalId = null;
    loading = undefined;
    waiting = false;
  };
  const load = () => {
    if (loading && !waiting) {
      return loading;
    }
    waiting = false;
    if (isBlocked(store)) {
      return Promise.resolve(null);
    }
    const landing = pageSnapshot();
    currentUrl = landing.url;
    loading = startWhenAllowed(landing);
    return loading;
  };

  return {
    async block() {
      if (state.visitorId) {
        await api.consent(pixelId, state.visitorId, {
          action: "revoked",
          scope: "global",
        });
        emit("user.consent.revoked.global", {});
      }
    },
    async enrich(externalId: string, additional?: JsonObject) {
      if (waiting) {
        await load();
      }
      if (!(await consent.identificationAllowed())) {
        return;
      }
      await enrich(externalId, additional);
      emit("user.cerebro", { ...additional, externalId });
    },
    forget,
    async identify(externalId: string, additional?: JsonObject) {
      if (
        store.read("last_identified_id") === externalId &&
        !settings.forceIdentity
      ) {
        return;
      }
      const now = Date.now();
      if (identifiedAt && now - identifiedAt < identifyInterval) {
        return;
      }
      if (waiting) {
        await load();
      }
      if (!loading || !(await loading)) {
        return;
      }
      if (!(await consent.identificationAllowed())) {
        return;
      }
      state.externalId = externalId;
      await enrich(externalId, additional);
      if (signal.aborted) {
        return;
      }
      // The saved ID prevents repeats. The interval replaces it without storage.
      if (!store.write("last_identified_id", externalId)) {
        identifiedAt = now;
      }
      emit("user.identified", { ...additional, externalId });
    },
    instanceKey,
    load,
    async page() {
      if (!loading || waiting) {
        await load();
        return;
      }
      const snapshot = pageSnapshot();
      if (snapshot.url !== currentUrl) {
        previousUrl = currentUrl;
        currentUrl = snapshot.url;
      }
      const referrer = previousUrl ?? snapshot.referrer;
      const visitorId = await loading;
      if (
        !visitorId ||
        visitorId !== state.visitorId ||
        isBlocked(store) ||
        snapshot.url === activityUrl ||
        !(await consent.identificationAllowed())
      ) {
        return;
      }
      activityUrl = snapshot.url;
      activitySequence += 1;
      const sequence = activitySequence;
      try {
        await sendActivity(visitorId, { ...snapshot, referrer });
      } catch (error) {
        if (sequence === activitySequence) {
          activityUrl = undefined;
        }
        throw error;
      }
    },
    pixelId,
    removeVisitor() {
      forget();
      block(store);
      emit("visitor.removed", {});
    },
    settings,
    state,
  };
};
export type VectorInstance = ReturnType<typeof createInstance>;
