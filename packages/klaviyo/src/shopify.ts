import { later } from "@ownside/core/client";

interface CustomerPrivacy {
  analyticsProcessingAllowed?: () => boolean;
  marketingAllowed?: () => boolean;
}
interface Shop {
  customerPrivacy?: CustomerPrivacy;
  loadFeatures?: (
    features: { name: string; version: string }[],
    done: (error?: Error) => void
  ) => void;
}
type Host = Window & { Shopify?: Shop };

const patience = 5000;
const isAllowed = ({
  analyticsProcessingAllowed,
  marketingAllowed,
}: CustomerPrivacy) =>
  analyticsProcessingAllowed?.() === true && marketingAllowed?.() === true;

const waitForAnswer = (signal: AbortSignal, shop: Shop, task: () => void) => {
  if (!shop.customerPrivacy || isAllowed(shop.customerPrivacy)) {
    task();
    return;
  }
  document.addEventListener(
    "visitorConsentCollected",
    (event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      if (
        detail?.analyticsAllowed === true &&
        detail.marketingAllowed === true
      ) {
        task();
      }
    },
    { signal }
  );
  document.addEventListener("trackingConsentAccepted", task, { signal });
};

/** Wait for Shopify's customer privacy choice. Other sites continue at once. */
export const whenShopAllows = (signal: AbortSignal, start: () => void) => {
  const host: Host = window;
  const shop = host.Shopify;
  let started = false;
  const task = () => {
    if (!started && !signal.aborted) {
      started = true;
      start();
    }
  };
  if (!shop?.loadFeatures || shop.customerPrivacy) {
    waitForAnswer(signal, shop ?? {}, task);
    return;
  }
  const load = (version: string, failed: () => void) =>
    shop.loadFeatures?.(
      [{ name: "consent-tracking-api", version }],
      (problem) => (problem ? failed() : waitForAnswer(signal, shop, task))
    );
  load("1.0", () => load("0.1", task));
  later(signal, patience, () => {
    if (!shop.customerPrivacy) {
      task();
    }
  });
};
