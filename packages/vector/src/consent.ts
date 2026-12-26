import { every } from "@ownside/core/client";

type Decision = boolean | Promise<boolean>;
interface TcData {
  purpose?: { consents?: Record<string, boolean> };
  vendor?: { consents?: Record<string, boolean> };
}
type TcfApi = (
  command: string,
  version: number,
  reply: (data: TcData | null, success: boolean) => void
) => void;
export interface ConsentHost extends Window {
  __tcfapi?: TcfApi;
  __vectorConsent?: {
    isIdentificationAllowed?: () => Decision;
    isIpCompanyLookupAllowed?: () => Decision;
  };
  __vectorIdentificationTcfPurposes?: number[];
  __vectorNotifyIdentificationConsent?: () => void;
  __vectorNotifyIpCompanyLookupConsent?: () => void;
  __vectorTcfPurposes?: number[];
  __vectorTcfVendorId?: number | string | null;
}

const queryTcf = (host: ConsentHost, purposes: number[]) => {
  const { promise, resolve } = Promise.withResolvers<boolean | null>();
  if (!host.__tcfapi) {
    return Promise.resolve(null);
  }
  const timer = setTimeout(() => resolve(null), 5000);
  host.__tcfapi("getTCData", 2, (data, success) => {
    clearTimeout(timer);
    const vendor = host.__vectorTcfVendorId;
    const allowed = purposes.every(
      (purpose) => data?.purpose?.consents?.[purpose] === true
    );
    const vendorAllowed =
      vendor === undefined ||
      vendor === null ||
      Number.isNaN(Number(vendor)) ||
      data?.vendor?.consents?.[Number(vendor)] === true;
    resolve(success ? allowed && vendorAllowed : null);
  });
  return promise;
};

/** The answer of the site's consent manager, or null when it gave none. */
const decide = async (
  host: ConsentHost,
  hook: (() => Decision) | undefined,
  purposes: number[] | undefined
) => {
  try {
    if (hook) {
      return Boolean(await hook());
    }
    return purposes?.length ? await queryTcf(host, purposes) : null;
  } catch {
    return null;
  }
};

/** Run waiting work after a consent signal reports that the visitor has agreed. */
const gate = (granted: () => Promise<boolean>) => {
  const waiting = new Map<string, () => void>();
  return {
    async check() {
      if (!(await granted())) {
        return;
      }
      const ready = [...waiting.values()];
      waiting.clear();
      for (const task of ready) {
        task();
      }
    },
    granted,
    waiting,
  };
};

const whenTcfExists = (
  host: ConsentHost,
  signal: AbortSignal,
  found: (api: TcfApi) => void,
  missing: () => void
) => {
  if (host.__tcfapi) {
    found(host.__tcfapi);
    return;
  }
  const started = Date.now();
  const stop = every(signal, 250, () => {
    if (host.__tcfapi) {
      stop();
      found(host.__tcfapi);
    } else if (Date.now() - started >= 10_000) {
      stop();
      missing();
    }
  });
};

/**
 * Read the hooks that a site uses to connect its consent manager to Vector.
 * `onWithdrawn` runs when the visitor refuses identification after agreeing.
 */
export const vectorConsent = (
  signal: AbortSignal,
  host: ConsentHost,
  onWithdrawn: () => void
) => {
  let agreed = false;
  const identification = gate(async () => {
    const answer = await decide(
      host,
      host.__vectorConsent?.isIdentificationAllowed,
      host.__vectorIdentificationTcfPurposes
    );
    if (signal.aborted) {
      return false;
    }
    if (answer) {
      agreed = true;
    } else if (agreed && answer === false) {
      agreed = false;
      onWithdrawn();
    }
    return answer === true;
  });
  const company = gate(async () => {
    const answer = await decide(
      host,
      host.__vectorConsent?.isIpCompanyLookupAllowed,
      host.__vectorTcfPurposes
    );
    return answer === true;
  });
  const listening = { company: false, identification: false };
  const notify = () => {
    if (!signal.aborted) {
      identification.check();
    }
  };
  const notifyCompany = () => {
    if (!signal.aborted) {
      company.check();
    }
  };
  const configured = () =>
    Boolean(
      host.__vectorConsent?.isIdentificationAllowed ||
      host.__vectorIdentificationTcfPurposes?.length
    );
  /** Hear about every later answer, both consent and refusal. */
  const listen = () => {
    const hook = host.__vectorConsent?.isIdentificationAllowed;
    if (hook) {
      host.__vectorNotifyIdentificationConsent = notify;
    }
    if (
      !listening.identification &&
      host.__vectorIdentificationTcfPurposes?.length
    ) {
      listening.identification = true;
      whenTcfExists(
        host,
        signal,
        (api) => {
          api("addEventListener", 2, notify);
          notify();
        },
        () => {
          listening.identification = false;
          if (!hook) {
            identification.waiting.clear();
          }
        }
      );
    }
  };
  signal.addEventListener(
    "abort",
    () => {
      identification.waiting.clear();
      company.waiting.clear();
      if (host.__vectorNotifyIdentificationConsent === notify) {
        delete host.__vectorNotifyIdentificationConsent;
      }
      if (host.__vectorNotifyIpCompanyLookupConsent === notifyCompany) {
        delete host.__vectorNotifyIpCompanyLookupConsent;
      }
    },
    { once: true }
  );
  return {
    companyAllowed: company.granted,
    /** True unless the site connected a consent manager that has not agreed. */
    async identificationAllowed() {
      if (!configured()) {
        return true;
      }
      const allowed = await identification.granted();
      if (allowed) {
        listen();
      }
      return allowed;
    },
    managed: configured,
    whenCompanyAllowed(key: string, task: () => void) {
      company.waiting.set(key, task);
      if (host.__vectorConsent?.isIpCompanyLookupAllowed) {
        host.__vectorNotifyIpCompanyLookupConsent ??= notifyCompany;
      }
      if (!listening.company && host.__tcfapi) {
        listening.company = true;
        host.__tcfapi("addEventListener", 2, notifyCompany);
      }
    },
    whenIdentificationAllowed(key: string, task: () => void) {
      if (signal.aborted) {
        return;
      }
      identification.waiting.set(key, task);
      listen();
      if (host.__vectorConsent?.isIdentificationAllowed) {
        notify();
      }
    },
  };
};
export type VectorConsent = ReturnType<typeof vectorConsent>;
