/** Project settings. A Clarity tag passes the same fields to `clarity("start", …)`. */
export interface ClaritySettings {
  /** Receives the data of ACTION commands in upload replies. */
  action: ((data: string) => void) | null;
  /** Rules that report a checksum of matching text: an ID and a CSS selector. */
  checksum: readonly (readonly [id: number, selector: string])[];
  /** Capture page text. Text is masked when this is false. */
  content: boolean;
  /** Names of cookies to report as variables once both storage types are granted. */
  cookies: readonly string[];
  /** Milliseconds added between uploads for each one already sent. */
  delay: number;
  /** Observe style rule changes only after the load event. */
  delayDom: boolean;
  /** Report the pointer type of presses and where scripted clicks come from. */
  diagnostics: boolean;
  /** A date code Microsoft assigns to the project. It is stored in the visitor cookie. */
  dob: number | null;
  /** Query parameter names whose values are removed from reported URLs. */
  drop: readonly string[];
  /** The upload address to use after a network failure. */
  fallback: string | null;
  /** Report checksums of edited field values. Off unless you enable it. */
  fraud: boolean;
  /** Accept cookies that another subdomain wrote. */
  includeSubdomains: boolean;
  /** Collect interactions without the page layout until an upgrade. */
  lean: boolean;
  /** With `lean`, also skip style and layout observers. */
  lite: boolean;
  /** Selectors whose text and images are masked. */
  mask: readonly string[];
  /** Add-ons to start with every page: an address and an ID, as in MODULE replies. */
  modules: readonly string[];
  projectId: string | null;
  /** Named page regions: a name and a CSS selector. */
  regions: readonly (readonly [name: string, selector: string])[];
  /** Receives a description of internal failures. */
  report: string | null;
  /** Milliseconds to wait before recording the next route. */
  restart: number;
  /** Combine repetitive DOM changes. */
  throttleDom: boolean;
  /** Store visitor and session cookies. */
  track: boolean;
  /** Selectors whose content is never masked, or `!name` for part of a class or ID. */
  unmask: readonly string[];
  /** Called when a lean recording becomes a full one. */
  upgrade: ((key: string) => void) | null;
  /** The upload address, or a function that receives each payload. */
  upload: string | ((payload: string) => void) | null;
}

export const defaultSettings = (): ClaritySettings => ({
  action: null,
  checksum: [],
  content: true,
  cookies: [],
  delay: 1000,
  delayDom: false,
  diagnostics: false,
  dob: null,
  drop: [],
  fallback: null,
  fraud: false,
  includeSubdomains: true,
  lean: false,
  lite: false,
  mask: [],
  modules: [],
  projectId: null,
  regions: [],
  report: null,
  restart: 250,
  throttleDom: true,
  track: true,
  unmask: [],
  upgrade: null,
  upload: null,
});

/** Copy recognized settings. Tags also pass fields that only their loader reads. */
export const applySettings = (
  settings: ClaritySettings,
  changes: Partial<ClaritySettings>
) => {
  const known = Object.entries(changes).filter(([name]) =>
    Object.hasOwn(settings, name)
  );
  Object.assign(settings, Object.fromEntries(known));
};
