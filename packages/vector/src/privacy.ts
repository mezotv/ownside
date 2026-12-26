export interface PrivacySignals {
  blocked: boolean;
  gdpr?: { applies: boolean | undefined; text: string | undefined };
  gpp?: { sections: number[]; text: string };
  usp?: string;
}

interface TcfNotice {
  eventStatus?: string;
  gdprApplies?: boolean;
  listenerId?: number;
  purpose?: { consents?: Record<string, boolean> };
  specialFeatureOptins?: Record<string, boolean>;
  tcString?: string;
  vendor?: { consents?: Record<string, boolean> };
}
interface GppPing {
  applicableSections?: number[];
  gppString?: string;
  gppVersion?: number | string;
  signalStatus?: string;
}
interface GppNotice {
  listenerId?: number;
  pingData?: GppPing;
}
interface PrivacyHost extends Window {
  __gpp?: (
    command: string,
    reply: ((notice: GppNotice | null, success: boolean) => void) | undefined,
    parameter?: number,
    version?: string
  ) => GppNotice | undefined;
  __tcfapi?: (
    command: string,
    version: number,
    reply: (notice: TcfNotice, success: boolean) => void,
    parameter?: number
  ) => void;
  __uspapi?: (
    command: string,
    version: number,
    reply: (notice: { uspString?: string } | null, success: boolean) => void
  ) => void;
}

const purposes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const features = [1, 2];
const liveIntentVendor = 148;

const permits = (notice: TcfNotice) =>
  Boolean(notice.tcString) &&
  purposes.every((id) => notice.purpose?.consents?.[id] === true) &&
  features.every((id) => notice.specialFeatureOptins?.[id] === true) &&
  notice.vendor?.consents?.[liveIntentVendor] === true;

/**
 * Read the TCF, GPP and US Privacy signals that govern LiveIntent. Each source has
 * 100 ms to answer. Later answers go to the listener until the signal aborts.
 */
export const readPrivacy = async (
  signal: AbortSignal,
  onChange: (privacy: PrivacySignals) => void,
  host: PrivacyHost = window
) => {
  const privacy: PrivacySignals = { blocked: false };
  let ready = false;
  const changed = () => {
    if (ready && !signal.aborted) {
      onChange({ ...privacy });
    }
  };
  const answers: Promise<null>[] = [];
  const answer = () => {
    const { promise, resolve } = Promise.withResolvers<null>();
    setTimeout(resolve, 100, null);
    answers.push(promise);
    return () => resolve(null);
  };
  if (host.__tcfapi) {
    const answered = answer();
    host.__tcfapi("addEventListener", 2, (notice, success) => {
      const settled =
        notice?.gdprApplies === false ||
        notice?.eventStatus === "tcloaded" ||
        notice?.eventStatus === "useractioncomplete";
      if (!success || !settled || signal.aborted) {
        return;
      }
      privacy.gdpr = { applies: notice.gdprApplies, text: notice.tcString };
      privacy.blocked = Boolean(notice.gdprApplies) && !permits(notice);
      const { listenerId } = notice;
      signal.addEventListener(
        "abort",
        () =>
          host.__tcfapi?.(
            "removeEventListener",
            2,
            () => {
              // Nothing depends on the removal result.
            },
            listenerId
          ),
        { once: true }
      );
      answered();
      changed();
    });
  }
  if (host.__gpp) {
    const answered = answer();
    const accept = (notice: GppNotice | null | undefined) => {
      const ping = notice?.pingData;
      if (ping?.signalStatus !== "ready" || signal.aborted) {
        return;
      }
      privacy.gpp = {
        sections: ping.applicableSections ?? [],
        text: ping.gppString ?? "",
      };
      answered();
      changed();
    };
    accept(host.__gpp("addEventListener", accept, undefined, "1.1"));
  }
  if (host.__uspapi) {
    const answered = answer();
    host.__uspapi("getUSPData", 1, (notice, success) => {
      if (success && notice?.uspString) {
        privacy.usp = notice.uspString;
      }
      answered();
    });
  }
  await Promise.all(answers);
  ready = true;
  return { ...privacy };
};
