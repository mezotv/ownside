import type { Feature, Host } from "./host.js";

type CrispCommand = [
  action: "set",
  name: "session:data",
  values: [name: string, value: string][][],
];
interface ChatWindow extends Window {
  $crisp?: { push: (command: CrispCommand) => void };
  Intercom?: (command: string, ...details: (string | object)[]) => void;
}
interface Links {
  person: string;
  replay: string;
}
type Send = (links: Links) => void;

/** Show support staff which PostHog person and session a chat belongs to. */
export class ChatLinks implements Feature {
  readonly #host: Host;
  readonly #readLinks: () => Links;
  readonly #stops = new Map<string, () => void>();

  constructor(host: Host, readLinks: () => Links) {
    this.#host = host;
    this.#readLinks = readLinks;
  }
  start() {
    this.onOptions();
  }
  onOptions(page: ChatWindow = window) {
    const { crispChat, intercom } = this.#host.config.integrations ?? {};
    this.#toggle("crispChat", crispChat, () => {
      const { $crisp: crisp } = page;
      return (
        crisp &&
        (({ person, replay }) =>
          crisp.push([
            "set",
            "session:data",
            [
              [
                ["posthogSessionURL", replay],
                ["posthogPersonURL", person],
              ],
            ],
          ]))
      );
    });
    this.#toggle("intercom", intercom, () => {
      const { Intercom: send } = page;
      return (
        send &&
        (({ person, replay }) => {
          send("update", {
            latestPosthogPersonURL: person,
            latestPosthogReplayURL: replay,
          });
          send("trackEvent", "posthog:sessionInfo", {
            personUrl: person,
            replayUrl: replay,
          });
        })
      );
    });
  }
  onSessionReplaced() {
    this.dispose();
    this.onOptions();
  }
  #toggle(
    name: string,
    wanted: boolean | undefined,
    find: () => Send | undefined
  ) {
    if (!wanted) {
      this.#stops.get(name)?.();
      this.#stops.delete(name);
      return;
    }
    if (this.#stops.has(name) || !this.#host.capturing) {
      return;
    }
    const send = find();
    if (!send) {
      this.#host.log.warn(`${name} was not found on this page.`);
      return;
    }
    const sent = new Set<string>();
    const stop = this.#host.session?.onChange((id) => {
      if (!sent.has(id) && this.#host.capturing) {
        sent.add(id);
        send(this.#readLinks());
      }
    });
    if (stop) {
      this.#stops.set(name, stop);
    }
  }
  dispose() {
    for (const stop of this.#stops.values()) {
      stop();
    }
    this.#stops.clear();
  }
}
