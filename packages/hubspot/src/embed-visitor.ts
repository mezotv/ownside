import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import type { Notes } from "./embed-notes.js";
import { trackingValues } from "./embed-notes.js";
import { emailName } from "./embed-parts.js";
import type { EmbedForm } from "./embed-parts.js";
import type { EmbedState } from "./embed-state.js";
import { request } from "./page-request.js";

const pause = 500;
const remembered = 30;
/** Which questions HubSpot can leave out for an address, by request. */
const answered = new Map<string, readonly string[]>();

export interface VisitorHost {
  form: EmbedForm;
  /** Where HubSpot answers about this form, without the question. */
  locate: (question: "shorten" | "visitor") => string;
  notes: Notes;
  redraw: () => void;
  signal: AbortSignal;
  state: EmbedState;
}
/** What HubSpot knows of the visitor of a form. */
export const createEmbedVisitor = ({
  form,
  locate,
  notes,
  redraw,
  signal,
  state,
}: VisitorHost) => {
  let country = "";
  let isShortening = false;
  let lastEmail = "";
  let waiting: (() => void) | undefined;
  let run = 0;
  const askWhatIsKnown = async (url: string) => {
    const before = answered.get(url);
    if (before) {
      return before;
    }
    const { status, text } = await request({ method: "GET", signal, url });
    const data = parseFields(text);
    if (status < 200 || status >= 300 || !data) {
      return;
    }
    const names = listOf(data.propertyReferences).filter(isText);
    if (answered.size > remembered) {
      const [oldest = ""] = answered.keys();
      answered.delete(oldest);
    }
    answered.set(url, names);
    return names;
  };
  const shorten = async (email: string) => {
    run += 1;
    const own = run;
    isShortening = true;
    redraw();
    const names = await askWhatIsKnown(`${locate("shorten")}?email=${email}`);
    if (own !== run || signal.aborted) {
      return;
    }
    isShortening = false;
    if (names) {
      state.shorten(names);
    }
    redraw();
  };
  return {
    get country() {
      return country;
    },
    /** The email decides which other questions the form still asks. */
    follow() {
      const email = textOf(state.answers.get(emailName)?.value) ?? "";
      if (form.settings.shortenForm !== true || !email || email === lastEmail) {
        return;
      }
      lastEmail = email;
      waiting?.();
      waiting = later(signal, pause, () => {
        void quietly(shorten(email));
      });
    },
    get isShortening() {
      return isShortening;
    },
    /** Fill in what HubSpot knows of a visitor, whom its cookie names. */
    async recognize(hutk: string) {
      const { text } = await request({
        method: "GET",
        signal,
        url: `${locate("visitor")}?hutk=${hutk}`,
      });
      const data = parseFields(text);
      if (!data || signal.aborted) {
        return;
      }
      country = textOf(data.countryCode) ?? "";
      state.recognize(fieldsOf(data.prePopulatePropertyValues));
      redraw();
    },
    /** Somebody else uses the browser. */
    reset() {
      state.forget();
      notes.forget(trackingValues);
      notes.add({ hutk: "" });
    },
  };
};
