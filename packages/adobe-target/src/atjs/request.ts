import type { Fields } from "@ownside/core/values";

import {
  createId,
  isEmpty,
  isFilled,
  isHolder,
  listIn,
  present,
} from "./checks.js";
import type { PageContext } from "./context.js";
import type { Identity } from "./identity.js";
import type { OptIn } from "./opt-in.js";
import { detailsOf, pageParams } from "./params.js";
import { previewMode, qaMode, traceToken } from "./preview.js";
import type { Providers } from "./providers.js";
import type { Config } from "./settings.js";
import type { Telemetry } from "./telemetry.js";
import type {
  Analytics,
  DeliveryRequest,
  RequestItem,
  TargetHost,
} from "./types.js";
import type { VisitorLink } from "./visitor.js";

export const optedOut = "Disabled due to optout";

interface Sources {
  context: PageContext;
  host: TargetHost;
  identity: Identity;
  optIn: OptIn;
  providers: Providers;
  settings: () => Config;
  telemetry: Telemetry;
  visitor: VisitorLink;
}
/** A request that is ready to send. */
export interface PreparedRequest extends DeliveryRequest {
  requestId: string;
  telemetry?: Fields;
}

const filledMembers = <Part extends object>(parts: Part): Partial<Part> =>
  // SAFETY: Leaving out members keeps the types of the others.
  Object.fromEntries(
    Object.entries(parts).filter(([, part]) => !isEmpty(part))
  ) as Partial<Part>;

const audienceManager = (values: Fields): Fields => {
  const hint = Number(values["MCAAMLH"] ?? Number.NaN);
  const blob = values["MCAAMB"];
  return {
    ...(!Number.isNaN(hint) && { locationHint: hint }),
    ...(isFilled(blob) && { blob }),
  };
};

const named = ({ address, index, name }: RequestItem) => ({
  ...(present(index) && { index }),
  ...(isFilled(name) && { name }),
  ...(!isEmpty(address) && { address }),
});

const pick = (known: string | undefined, own: string | undefined) =>
  isFilled(known) ? known : own;

export const createRequests = (sources: Sources) => {
  const { context, host, identity, optIn, providers, settings } = sources;
  const { telemetry, visitor } = sources;

  const describeMbox =
    (all: Fields, provided: Fields) =>
    (item: RequestItem): RequestItem => {
      const { name } = item;
      const config = settings();
      const params = {
        ...(name === config.globalMboxName ? all : provided),
        ...pageParams(host, config, name),
      };
      // SAFETY: The parts have the types of a request item.
      return { ...detailsOf(params, item), ...named(item) } as RequestItem;
    };
  const describeExecute = (
    { execute }: DeliveryRequest,
    all: Fields,
    provided: Fields
  ): DeliveryRequest["execute"] => {
    const mboxes = listIn(execute?.mboxes)
      .map(describeMbox(all, provided))
      .filter((mbox) => !isEmpty(mbox));
    return {
      ...(execute?.pageLoad && {
        // SAFETY: The details are a part of a request item.
        pageLoad: detailsOf(all, execute.pageLoad) as RequestItem,
      }),
      ...(mboxes.length > 0 && { mboxes }),
    };
  };
  const describePrefetch = (
    { prefetch }: DeliveryRequest,
    all: Fields,
    provided: Fields
  ): DeliveryRequest["prefetch"] => {
    const mboxes = listIn(prefetch?.mboxes);
    // SAFETY: The parts have the types of a request item.
    const views = listIn(prefetch?.views).map(({ index: _index, ...view }) => ({
      ...detailsOf(all, view),
      ...named(view),
    })) as RequestItem[];
    return {
      ...(mboxes.length > 0 && {
        mboxes: mboxes.map(describeMbox(all, provided)),
      }),
      ...(views.length > 0 && { views }),
    };
  };
  const describeVisitor = (id: Fields, all: Fields, values: Fields): Fields => {
    const deviceId = identity.deviceId();
    const thirdParty = [id["thirdPartyId"], all["mbox3rdPartyId"]].find(
      isFilled
    );
    const cloudId = [id["marketingCloudVisitorId"], values["MCMID"]].find(
      isFilled
    );
    const customers = isEmpty(id["customerIds"])
      ? visitor.customerIds()
      : id["customerIds"];
    return {
      ...(isFilled(deviceId) && { tntId: deviceId }),
      ...(thirdParty && { thirdPartyId: thirdParty }),
      ...(cloudId && { marketingCloudVisitorId: cloudId }),
      ...(!isEmpty(customers) && { customerIds: customers }),
    };
  };
  const build = (
    request: DeliveryRequest,
    values: Fields,
    provided: Fields
  ): PreparedRequest => {
    const config = settings();
    const all = {
      ...provided,
      ...pageParams(host, config, config.globalMboxName),
    };
    const { experienceCloud, property, trace } = request;
    const propertyToken = all["at_property"];
    const authorization = traceToken();
    const waiting = telemetry.take();
    return {
      context: context.describe(request.context, config),
      requestId: createId(),
      ...filledMembers({
        execute: describeExecute(request, all, provided),
        experienceCloud: filledMembers({
          analytics: experienceCloud?.analytics,
          audienceManager:
            experienceCloud?.audienceManager ?? audienceManager(values),
        }),
        id: describeVisitor(request.id ?? {}, all, values),
        notifications: request.notifications,
        prefetch: describePrefetch(request, all, provided),
        preview: request.preview ?? previewMode(),
        property: isFilled(property?.["token"])
          ? property
          : { ...(isFilled(propertyToken) && { token: propertyToken }) },
        qaMode: request.qaMode ?? qaMode(),
        trace: isFilled(trace?.["authorizationToken"])
          ? trace
          : { ...(authorization && { authorizationToken: authorization }) },
      }),
      ...(waiting && { telemetry: waiting }),
    };
  };
  return {
    /** Join a request with the Analytics hit of the same page. */
    analytics(
      consumer: string | undefined,
      { experienceCloud }: DeliveryRequest
    ): Analytics | undefined {
      if (!optIn.allowsAnalytics()) {
        return;
      }
      const given = experienceCloud?.analytics ?? {};
      const servers = visitor.trackingServers();
      const dataId = visitor.supplementalDataId(consumer ?? "");
      return filledMembers({
        logging: given.logging ?? settings().analyticsLogging,
        supplementalDataId: pick(dataId, given.supplementalDataId),
        trackingServer: pick(servers.trackingServer, given.trackingServer),
        trackingServerSecure: pick(
          servers.trackingServerSecure,
          given.trackingServerSecure
        ),
      });
    },
    /** Wait for the visitor and for the parameters of other services. */
    async prepare(request: DeliveryRequest, params: Fields) {
      const [values, provided] = await Promise.all([
        visitor.values(),
        providers.collect(),
        context.prepare(settings()),
      ]);
      if (isHolder(values) && values["MCOPTOUT"]) {
        throw new Error(optedOut);
      }
      return build(request, values, { ...provided, ...params });
    },
    /** Build a request at once, for example while the visitor leaves the page. */
    prepareNow: (request: DeliveryRequest, params: Fields) =>
      build(request, visitor.valuesNow(), {
        ...providers.latest(),
        ...params,
      }),
  };
};
export type Requests = ReturnType<typeof createRequests>;
