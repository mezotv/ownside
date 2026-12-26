import type { Context } from "./context.js";
import type { Query } from "./encoding.js";
import { encodeUser } from "./user-data.js";
import type { KnownUser } from "./user-data.js";

/** Hash what is known about the visitor before a hit leaves. */
export const userEncoder = ({
  consent,
  signal,
  transport,
}: Pick<Context, "consent" | "signal" | "transport">) => {
  const waiting = new Set<() => void>();
  return {
    /** Calls `receive` at once when nothing is known, or else after hashing. */
    encode(user: KnownUser | undefined, receive: (match: Query) => void) {
      if (!user) {
        receive({});
        return;
      }
      let open = true;
      const finish = (match: Query) => {
        if (open && !signal.aborted) {
          open = false;
          receive(match);
        }
      };
      const give = () => finish({});
      waiting.add(give);
      const search = async () => {
        try {
          const { em, emd, mode } = await encodeUser(user);
          // The visitor may have answered while the hashes were made.
          finish(
            consent.allowed("ad_user_data") ? { ec_mode: mode, em, emd } : {}
          );
        } catch {
          give();
        } finally {
          waiting.delete(give);
        }
      };
      void transport.track(search());
    },
    /** A page that closes does not wait for the hashes. */
    leave() {
      for (const give of waiting) {
        give();
      }
    },
  };
};
