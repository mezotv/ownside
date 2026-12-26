import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createStore } from "./database.js";
import type { Logger } from "./logger.js";
import type { FlagPersistence } from "./options.js";

/** The value of a flag for this visitor, with the experiment that chose it. */
export interface Variant extends Fields {
  experiment_id?: Value;
  fallback_reason?: "BACKEND_ERROR" | "FLAG_NOT_FOUND" | "NOT_READY";
  is_experiment_active?: Value;
  is_preview?: true;
  is_qa_tester?: Value;
  key?: Value;
  matched_url?: string | null;
  persisted_at_in_ms?: number;
  ttl_in_ms?: number;
  value?: Value;
  variant_source?: "fallback" | "network" | "persistence";
}
export interface PendingEvent extends Fields {
  event_name: string;
  first_time_event_hash: string;
  flag_id: string;
  flag_key: string;
  pending_variant: Fields;
  project_id: Value;
  property_filters: Value;
}
interface Saved {
  context: Fields;
  distinctId: Value;
  flagVariants: Record<string, Fields>;
  pendingFirstTimeEvents: Record<string, PendingEvent>;
  persistedAt: number;
}
const day = 86_400_000;
const policies = new Set([
  "networkOnly",
  "networkFirst",
  "persistenceUntilNetworkSuccess",
]);
const names = {
  database: "mixpanelFlagsDb",
  store: "mixpanelFlags",
  stores: ["mixpanelFlags"],
};

/** Delete saved flags without creating the database. */
const clearFlags = async (key: string) => {
  const store = createStore<Saved>({ ...names, create: false });
  try {
    await store.remove(key);
  } catch {
    // Without a database there is nothing to delete.
  }
};
export const purgeFlags = (token: string) =>
  clearFlags(`persisted_variants_for_${token}`);

/** Keep the last flags in IndexedDB, so that a page can use them before the network answers. */
export class FlagStore {
  readonly #canPersist: () => boolean;
  readonly #key: string;
  readonly #logger: Logger;
  readonly #options: FlagPersistence | undefined;
  readonly #store = createStore<Saved>(names);

  constructor(
    options: FlagPersistence | undefined,
    {
      canPersist,
      logger,
      token,
    }: { canPersist: () => boolean; logger: Logger; token: string }
  ) {
    this.#options = options;
    this.#key = `persisted_variants_for_${token}`;
    this.#canPersist = canPersist;
    this.#logger = logger;
  }

  #validOptions() {
    const options = this.#options;
    if (!options) {
      return;
    }
    if (!policies.has(options.variantLookupPolicy)) {
      this.#logger.error(
        "Invalid variantLookupPolicy",
        options.variantLookupPolicy
      );
      return;
    }
    if ((options.persistenceTtlMs ?? 1) <= 0) {
      this.#logger.error("persistenceTtlMs must be a positive number");
      return;
    }
    return options;
  }
  get policy() {
    return this.#canPersist()
      ? (this.#validOptions()?.variantLookupPolicy ?? "networkOnly")
      : "networkOnly";
  }

  async load(context: Fields) {
    if (this.policy === "networkOnly") {
      await this.clear();
      return;
    }
    const lifetime = this.#validOptions()?.persistenceTtlMs ?? day;
    try {
      const saved = await this.#store.get(this.#key);
      if (!saved || Date.now() - saved.persistedAt >= lifetime) {
        return;
      }
      if (saved.distinctId !== context.distinct_id) {
        await this.clear();
        return;
      }
      const flags = new Map<string, Variant>();
      for (const [name, variant] of Object.entries(saved.flagVariants)) {
        flags.set(name, {
          experiment_id: variant.experiment_id,
          is_experiment_active: variant.is_experiment_active,
          is_qa_tester: variant.is_qa_tester,
          key: variant.variant_key,
          persisted_at_in_ms: saved.persistedAt,
          ttl_in_ms: lifetime,
          value: variant.variant_value,
          variant_source: "persistence",
        });
      }
      return {
        expiresAt: saved.persistedAt + lifetime,
        flags,
        pending: saved.pendingFirstTimeEvents,
      };
    } catch (error) {
      this.#logger.error("Saved flags are unavailable", String(error));
      await this.clear();
    }
  }

  async save(
    context: Fields,
    flags: Map<string, Variant>,
    pending: Record<string, PendingEvent>
  ) {
    if (this.policy === "networkOnly") {
      return;
    }
    const stable = [...flags].filter(([, variant]) => !variant.is_preview);
    const saved: Saved = {
      context,
      distinctId: context.distinct_id,
      flagVariants: Object.fromEntries(
        stable.map(([name, variant]) => [
          name,
          {
            experiment_id: variant.experiment_id,
            is_experiment_active: variant.is_experiment_active,
            is_qa_tester: variant.is_qa_tester,
            variant_key: variant.key,
            variant_value: variant.value,
          },
        ])
      ),
      pendingFirstTimeEvents: Object.fromEntries(
        Object.entries(pending).filter(
          ([, event]) => !fieldsOf(flags.get(event.flag_key)).is_preview
        )
      ),
      persistedAt: Date.now(),
    };
    try {
      await this.#store.set(this.#key, saved);
    } catch (error) {
      this.#logger.error("Flags could not be saved", String(error));
    }
  }

  async clear() {
    if (!this.#canPersist()) {
      return;
    }
    await clearFlags(this.#key);
  }
}
