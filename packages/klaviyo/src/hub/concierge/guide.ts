import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import { snakeCase } from "../client.js";
import { drawNumber } from "../cohort.js";
import type { Hub } from "../context.js";
import { HubError } from "../hub-error.js";
import { within } from "../shop.js";
import { readEvents } from "./stream.js";

/** Something that visitors often look for. */
export interface Objective {
  id: string;
  title: string;
}
/** What the visitor wants to find: an objective, or words that can narrow a search. */
export type Search =
  | { objective: string }
  | { previous: Fields | null; query: string };

const patience = 1000;
const most = "3";
const accepted = 202;

const readObjectives = (reply: Fields): Objective[] =>
  listOf(reply.objectives)
    .map(fieldsOf)
    .map(({ id, title }) => ({ id: idOf(id), title: textOf(title) ?? "" }))
    .filter(({ id }) => id !== "");

/** Adaptive Search: its settings, its suggestions and its answers. */
export class Guide {
  private readonly hub: Hub;
  private readonly lists = new Map<string, Promise<Objective[]>>();
  private settings: Promise<Fields | undefined> | undefined;

  constructor(hub: Hub) {
    this.hub = hub;
  }

  get isEnabled() {
    return this.hub.settings.data.conciergeEnabled === true;
  }

  /** The settings, or nothing when the service has none. */
  read() {
    const ask = async () => {
      const { client } = this.hub;
      try {
        return fieldsOf(
          await client.ask(`concierge/settings/${client.account}`, {
            service: "public",
          })
        );
      } catch {
        // The usual settings apply.
      }
    };
    this.settings ??= ask();
    return this.settings;
  }
  /** Slow settings do not keep the visitor waiting. */
  readSoon() {
    return within(patience, this.read());
  }

  /** Whether this visitor is among those who get the search. */
  async admits() {
    const settings = await this.readSoon();
    const share = numberOf(settings?.rolloutPercent) ?? 100;
    if (share >= 100) {
      return true;
    }
    const visitor = this.hub.tracker.identity.clientId;
    if (share <= 0 || !visitor) {
      return false;
    }
    const { account } = this.hub.client;
    return (await drawNumber(`concierge:${account}:${visitor}`, 100)) < share;
  }

  /** What to suggest for some words, or in general. */
  suggest(query: string) {
    const known = this.lists.get(query);
    if (known) {
      return known;
    }
    const { client } = this.hub;
    const path = `objectives/${client.account}`;
    const ask = async () => {
      try {
        const reply = query
          ? client.ask(path, { search: { query, top_k: most } })
          : client.ask(`${path}/defaults`);
        return readObjectives(fieldsOf(await reply));
      } catch (error) {
        this.lists.delete(query);
        throw error;
      }
    };
    const list = ask();
    this.lists.set(query, list);
    return list;
  }

  /** The steps of an answer, as the service finds them. */
  // oxlint-disable-next-line jsdoc/require-yields -- The type says what it yields.
  async *answer(search: Search, signal: AbortSignal) {
    const { client } = this.hub;
    const path = `concierge/recommendations/${client.account}`;
    const headers = { Accept: "text/event-stream" };
    const response =
      "objective" in search
        ? await client.open(
            `${path}/objectives/${encodeURIComponent(search.objective)}`,
            { headers, signal }
          )
        : await client.open(path, {
            body: {
              previous: search.previous && snakeCase(search.previous),
              shopper_query: search.query,
            },
            headers,
            method: "POST",
            signal,
          });
    if (response.status === accepted || !isPresent(response.body)) {
      throw new HubError(response.status, "Expected recommendations");
    }
    yield* readEvents(response.body);
  }
}
