import { minute } from "./message-storage.js";
import type { Session } from "./session.js";

const key = "gist.web.embeds";
interface HiddenEmbeds {
  /** True hides an embed for good. A number is the time when it comes back. */
  hidden: Record<string, number | true>;
}

/** Which embedded messages the visitor closed, saw once or put off. */
export class EmbedState {
  /** Embeds that were closed on this page. */
  readonly #closed = new Set<string>();
  readonly #session: Session;
  /** Embeds that show on this page now. */
  readonly rendered = new Set<string>();
  #refreshed = false;

  constructor(session: Session) {
    this.#session = session;
  }

  #read(): HiddenEmbeds {
    const stored = this.#session.storage.read<HiddenEmbeds>(key);
    const now = Date.now();
    const hidden = Object.entries(stored?.hidden ?? {}).filter(
      ([, until]) => until === true || until > now
    );
    return { hidden: Object.fromEntries(hidden) };
  }

  #write(state: HiddenEmbeds) {
    this.#session.storage.write(key, state);
    this.#refreshed = true;
  }

  isHidden(id: string) {
    if (this.#closed.has(id)) {
      return true;
    }
    const state = this.#read();
    // One write for each page keeps the state from running out.
    if (!this.#refreshed && this.#session.storage.read(key)) {
      this.#write(state);
    }
    return Object.hasOwn(state.hidden, id);
  }

  hide(id: string, minutes?: number) {
    const { hidden } = this.#read();
    const until = minutes ? Date.now() + minutes * minute : true;
    this.#write({ hidden: { ...hidden, [id]: until } });
  }

  close(id: string) {
    this.#closed.add(id);
  }
}
