import { createConsent } from "./embed-consent.js";
import { createDate } from "./embed-date.js";
import type { DateHost } from "./embed-date.js";
import { createDropdown } from "./embed-dropdown.js";
import { createFields } from "./embed-fields.js";
import { createLayout } from "./embed-layout.js";
import type { DrawPart } from "./embed-layout.js";
import { createPhone } from "./embed-phone.js";
import { createShell } from "./embed-shell.js";
import type { DrawField, FieldKit, ViewHost } from "./embed-shell.js";

export interface EmbedViewHost {
  /** Parts that need more than their question to draw. */
  captcha: (kit: FieldKit) => Record<string, DrawPart>;
  date: DateHost;
  host: ViewHost;
}
/** Draw the parts of a form. */
export const createEmbedView = ({ captcha, date, host }: EmbedViewHost) => {
  const { state } = host;
  const kit: FieldKit = { host, shell: createShell(host) };
  const fields = new Map<string, DrawField>(
    Object.entries({
      ...createFields(kit),
      date: createDate(kit, date),
      dropdownSelect: createDropdown(kit),
      phoneNumber: createPhone(kit),
    })
  );
  const parts = new Map<string, DrawPart>();
  /** Draw a part, unless a rule hides it. */
  const draw: DrawPart = (part) => {
    const field = fields.get(part.kind);
    if (field) {
      const answer = state.answers.get(part.name);
      return answer && !state.isHidden(part) && field(part, answer);
    }
    // This part has something to note when it disappears.
    const isWatching = part.kind === "emailTrackingConsent";
    return (
      (isWatching || !state.isHidden(part)) && parts.get(part.kind)?.(part)
    );
  };
  for (const [kind, drawPart] of Object.entries({
    ...createLayout(kit, draw),
    ...createConsent(kit),
    ...captcha(kit),
  })) {
    parts.set(kind, drawPart);
  }
  return draw;
};
