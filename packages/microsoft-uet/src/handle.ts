import { tagIdOf } from "./client.js";
import type { Uet } from "./client.js";
import type { UetCommand, UetSettings, UetSignals } from "./types.js";

/**
 * What the page holds for a tag that comes and goes with consent. It has the
 * public members of the vendor's object. While consent is denied, it drops
 * every command and has no data.
 */
export class UetHandle {
  readonly settings: UetSettings;
  readonly tag: string;
  readonly version: number;
  private readonly current: () => Uet | undefined;
  private readonly pageAsked: (() => void) | undefined;

  constructor(
    settings: UetSettings,
    current: () => Uet | undefined,
    pageAsked?: () => void
  ) {
    this.settings = settings;
    this.current = current;
    this.pageAsked = pageAsked;
    this.tag = tagIdOf(settings);
    this.version = String(settings.Ver) === "1" ? 1 : 2;
  }

  get beaconParams() {
    return this.current()?.beaconParams ?? {};
  }
  get pageId() {
    return this.current()?.pageId ?? "";
  }
  get snippetEventQueue() {
    return this.current()?.snippetEventQueue ?? [];
  }
  get uetLoaded() {
    return this.current()?.uetLoaded ?? false;
  }

  insightsGetCookie(kind: 0 | 1) {
    return this.current()?.insightsGetCookie(kind) ?? null;
  }
  insightsSetCookie(value: string, kind: 0 | 1) {
    this.current()?.insightsSetCookie(value, kind);
  }
  push(...command: UetCommand) {
    if (command.length === 1 && command[0] === "pageLoad") {
      this.pageAsked?.();
    }
    this.current()?.push(...command);
  }
  async reportDuplicate() {
    await this.current()?.reportDuplicate();
  }
  setExternalMid(id: string) {
    this.current()?.setExternalMid(id);
  }
  setUserSignals(signals: UetSignals) {
    this.current()?.setUserSignals(signals);
  }
}
