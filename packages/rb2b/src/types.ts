import type { Fields, Value } from "@ownside/core/values";

/** A visitor's location, in the names of ip-api.com. Other fields are sent as they are. */
export interface Location extends Fields {
  countryCode?: string;
  hosting?: boolean;
  proxy?: boolean;
}

export interface LiveIntentClient {
  /** Called with false when the visitor denies consent, to delete stored identifiers. */
  consent?: (granted: boolean) => void;
  dispose: () => void;
  resolve: (options: {
    qf: string;
    resolve: string[];
  }) => Promise<Record<string, Value>>;
}
/** RB2B supplies the lookup settings. Your factory supplies the LiveIntent app ID. */
export type LiveIntentFactory = (options: {
  identityResolutionConfig: { publisherId: number };
  sync: false;
}) => LiveIntentClient;

export interface Rb2bOptions {
  /** Account key from `reb2b.load`. */
  accountKey: string;
  /** Name of RB2B's API gateway, from the published script. */
  apiGateway?: string;
  /** Send each visit without a call to `collect()`. Defaults to true. */
  autoTrigger?: boolean;
  /** Also send visitors whose company can be found but whose identity is unknown. Defaults to true. */
  companyCollection?: boolean;
  /** False sends nothing and stores nothing until `setConsent(true)`. */
  consent?: boolean;
  /** Send nothing at all. */
  disableEvents?: boolean;
  /** Send each visitor once in 30 days. */
  disableRepeats?: boolean;
  /** Parts of the host names on which RB2B may run. An empty list allows every host. */
  domains?: string[];
  /** Paths that are not sent. Up to three characters match the whole path, others a part of it. */
  excludeOnUrl?: string[];
  /** Cookie or storage entry with your own visitor ID. */
  externalCookie?: string;
  /** Send only visitors in the United States. Defaults to true. */
  geoFence?: boolean;
  /**
   * Find the visitor's location. Pass a function, or the ip-api.com key from the published
   * script. Without a location no visitor in the fence is known, so nothing is sent.
   */
  geography?: { ipApiKey: string } | (() => Promise<Location>);
  /**
   * Ask partners for the MD5 digest of the visitor's email address. Each request lets that
   * company recognize the visitor.
   */
  identity?: {
    /** Request `alocdn.com`. */
    alocdn?: boolean;
    /** Call `createLiveIntent({ ...options, appId })` with your LiveIntent app ID. */
    liveIntent?: LiveIntentFactory;
    /** Request `a.usbrowserspeed.com`. */
    usBrowserSpeed?: boolean;
  };
  /** Extra values that are sent with a visit, as in `window.rb2bConfig.options`. */
  options?: Fields;
  /** The address of the published script, which is sent with each visit. */
  scriptUrl?: string;
  /** Paths that are sent when `autoTrigger` is false. */
  triggerOnUrl?: string[];
  /** Answer RB2B's dashboard when it opens the page with `verifyge=true`. */
  verification?: boolean;
}

export interface Rb2bGlobal {
  readonly assignIdentity: (id: number | string) => void;
  readonly collect: () => void;
  readonly loaded: true;
}
