import { quietly } from "@ownside/core/async";

const isGone = (status: number) => status === 404 || status === 410;

/** Ask the site itself whether a page exists, once per address. */
export const pageChecks = (signal: AbortSignal) => {
  let url: string | undefined;
  let answer: Promise<boolean> | undefined;
  let known: boolean | undefined;

  const statusOf = async (address: string, method: string) => {
    const { status } = await fetch(address, {
      cache: "no-store",
      credentials: "same-origin",
      method,
      signal,
    });
    return status;
  };
  /** Some servers answer 404 only because they do not know HEAD. */
  const ask = async (address: string) =>
    isGone(await statusOf(address, "HEAD")) &&
    isGone(await statusOf(address, "GET"));
  const start = async (address: string) => {
    const isMissing = (await quietly(ask(address))) ?? false;
    if (url === address) {
      known = isMissing;
    }
    return isMissing;
  };
  return {
    /** Whether the server says that a page does not exist. */
    async isMissing(address: string) {
      if (url !== address || !answer) {
        url = address;
        known = undefined;
        answer = start(address);
      }
      return await answer;
    },
    /** The answer for a page, if it has arrived. */
    known: (address: string) => (url === address ? known : undefined),
  };
};
export type PageChecks = ReturnType<typeof pageChecks>;
