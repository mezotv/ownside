/** Clarity's record of which kinds of storage the visitor allows. */
export interface StorageStatus {
  ad_Storage: string;
  analytics_Storage: string;
  /** Who reported the choice. Clarity uses numeric codes. */
  source: number;
}
export type StorageChoice = Partial<StorageStatus>;

export const StorageSource = {
  Api: 4,
  ApiV2: 5,
  Cookie: 6,
  Google: 2,
  Implicit: 0,
} as const;

const granted = "granted";
export const allowsAnalytics = (status: StorageStatus) =>
  status.analytics_Storage === granted;
export const allowsAds = (status: StorageStatus) =>
  status.ad_Storage === granted;
export const statusFor = (allowed: boolean, source: number): StorageStatus => {
  const state = allowed ? granted : "denied";
  return { ad_Storage: state, analytics_Storage: state, source };
};

/** Tell a choice that the page reported from one that Clarity assumed. */
export const isChosen = ({ source }: StorageStatus) =>
  source !== StorageSource.Implicit && source !== StorageSource.Cookie;

/** Fill in what a choice leaves out from the current status. */
export const mergeChoice = (
  current: StorageStatus | undefined,
  choice: StorageChoice,
  source: number
): StorageStatus => ({
  ad_Storage: (
    choice.ad_Storage ??
    current?.ad_Storage ??
    "denied"
  ).toLowerCase(),
  analytics_Storage: (
    choice.analytics_Storage ??
    current?.analytics_Storage ??
    "denied"
  ).toLowerCase(),
  source: choice.source ?? source,
});

/** The part of Google's consent mode that Clarity reads. */
interface GoogleConsent {
  addListener?: (types: string[], listener: () => void) => void;
  getConsentState?: (type: string) => number;
  usedUpdate?: boolean;
}
interface Host extends Window {
  google_tag_data?: { ics?: GoogleConsent };
}
const googleConsent = () => {
  const host: Host = window;
  return host.google_tag_data?.ics;
};
export const readGoogleConsent = (): StorageStatus | undefined => {
  const consent = googleConsent();
  if (!consent?.getConsentState) {
    return;
  }
  try {
    const analytics = consent.getConsentState("analytics_storage");
    const ads = consent.getConsentState("ad_storage");
    return {
      ad_Storage: ads === 1 ? granted : "denied",
      analytics_Storage: analytics === 1 ? granted : "denied",
      source: StorageSource.Google,
    };
  } catch {
    // Google's object can change its shape.
  }
};
export const usesGoogleConsent = () => googleConsent()?.usedUpdate === true;
/** Google offers no way to remove a listener, so callers must ignore late calls. */
export const observeGoogleConsent = (listener: () => void) =>
  googleConsent()?.addListener?.(["ad_storage", "analytics_storage"], listener);
