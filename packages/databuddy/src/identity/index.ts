import { clerkIdentity } from "./clerk.js";
import { sessionIdentity } from "./session.js";
import { createApply, unavailable } from "./source.js";
import type { IdentityHost, IdentitySource } from "./source.js";
import { supabaseIdentity } from "./supabase.js";
import { workosIdentity } from "./workos.js";
import type { GetWorkOSUser } from "./workos.js";

export type IdentityProvider =
  | "better-auth"
  | "clerk"
  | "next-auth"
  | "supabase"
  | "workos";

/** Identify the user that a sign-in provider knows. */
export const createIdentity = (
  signal: AbortSignal,
  host: IdentityHost,
  provider: IdentityProvider,
  getWorkOSUser: GetWorkOSUser | undefined
): IdentitySource => {
  const apply = createApply(host);
  switch (provider) {
    case "better-auth":
    case "next-auth": {
      return sessionIdentity(signal, host, apply, provider);
    }
    case "clerk": {
      return clerkIdentity(signal, host, apply);
    }
    case "supabase": {
      return supabaseIdentity(signal, host, apply);
    }
    case "workos": {
      return workosIdentity(signal, host, apply, getWorkOSUser);
    }
    default: {
      host.warn(
        'Unknown identifyFrom provider. Use "workos", "clerk", "supabase", "better-auth" or "next-auth".'
      );
      return unavailable;
    }
  }
};
