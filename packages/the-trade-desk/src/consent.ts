import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

const timeout = 1000;

interface TcfData {
  gdprApplies?: boolean;
  listenerId?: number;
  tcString?: string;
}
interface GppPing {
  gppString?: string | null;
  gppVersion?: string;
}
interface GppEvent {
  data?: string;
  eventName?: string;
  listenerId?: number;
  pingData?: GppPing;
}
interface TcfState {
  applies: boolean;
  text?: string;
}
export interface ConsentHost extends Window {
  __gpp?: (
    command: string,
    callback?: ((event: GppEvent) => void) | null,
    parameter?: number
  ) => GppPing | undefined;
  __tcfapi?: (
    command: string,
    version: number,
    callback: (data: TcfData, success?: boolean) => void,
    parameter?: number
  ) => void;
}

/** Read the page's IAB consent signals, which every request passes on. */
export class PrivacySignals {
  private gpp: string | undefined;
  private listening = false;
  private readonly signal: AbortSignal;
  private tcf: TcfState | undefined;

  constructor(signal: AbortSignal) {
    this.signal = signal;
  }
  private readTcf(host: ConsentHost) {
    if (this.tcf || !host.__tcfapi) {
      return;
    }
    const state: TcfState = { applies: false };
    this.tcf = state;
    let expired = false;
    const cancel = later(this.signal, timeout, () => {
      expired = true;
    });
    host.__tcfapi("addEventListener", 2, (data, success) => {
      const { gdprApplies, listenerId, tcString } = data ?? {};
      if (this.signal.aborted) {
        host.__tcfapi?.(
          "removeEventListener",
          2,
          () => {
            // The page does not need to know the result.
          },
          listenerId
        );
      } else if (expired) {
        // A late answer is not trusted, so the visitor is treated as protected.
        state.applies = true;
      } else if (success) {
        cancel();
        state.applies = Boolean(gdprApplies);
        if (tcString !== undefined) {
          state.text = tcString;
        }
      }
    });
  }
  private readGpp(host: ConsentHost) {
    if (!host.__gpp) {
      return;
    }
    const ping = host.__gpp("ping");
    const data = ping?.gppVersion === "1.0" ? host.__gpp("getGPPData") : ping;
    if (data?.gppString !== undefined) {
      this.gpp = data.gppString ?? undefined;
      return;
    }
    if (this.listening) {
      return;
    }
    this.listening = true;
    let expired = false;
    const cancel = later(this.signal, timeout, () => {
      expired = true;
    });
    const stop = (listener?: number) => {
      this.listening = false;
      host.__gpp?.("removeEventListener", null, listener);
    };
    host.__gpp("addEventListener", (event) => {
      if (expired || this.signal.aborted) {
        stop(event.listenerId);
      } else if (event.eventName === "signalStatus" && event.data === "ready") {
        cancel();
        this.gpp = event.pingData?.gppString ?? undefined;
        stop(event.listenerId);
      }
    });
  }
  /** Ask the page for its signals and describe them for the frame request. */
  read() {
    const host: ConsentHost = window;
    this.readTcf(host);
    const signals = new Map<string, string>();
    if (this.tcf) {
      signals.set("gdpr", this.tcf.applies ? "1" : "0");
      if (this.tcf.text !== undefined) {
        signals.set("gdpr_consent", this.tcf.text);
      }
      return signals;
    }
    this.readGpp(host);
    if (this.gpp !== undefined) {
      signals.set("gpp_consent", this.gpp);
    }
    return signals;
  }
  /** Add the signals to an event. They replace a setting that the page passed itself. */
  apply(settings: Fields[]) {
    if (this.tcf) {
      return {
        fields: {
          gdpr: this.tcf.applies,
          gdpr_consent: this.tcf.text ?? "",
        } satisfies Fields,
        settings: settings.filter(({ privacy_type: kind }) => kind !== "GDPR"),
      };
    }
    if (this.gpp) {
      return {
        fields: { gpp_consent: this.gpp } satisfies Fields,
        settings: settings.filter(({ privacy_type: kind }) => kind !== "GPP"),
      };
    }
    return { fields: {}, settings };
  }
}
