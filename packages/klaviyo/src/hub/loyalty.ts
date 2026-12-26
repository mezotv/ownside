import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import { idOf } from "../forms/data.js";
import type { Hub } from "./context.js";

/** Programs whose points come with the profile. Every other one is Smile. */
const own = new Set(["custom_loyalty", "yotpo"]);
const couponIcon =
  "https://cdn.sweettooth.io/v1/images/rewards/free-product.svg";

/** What Smile, when the store loads it, offers to the page. */
interface Smile {
  customer?: { current: () => Fields | null };
  customerPointsProducts: { get: () => Promise<Value> };
  customerPointsWallet: { get: () => Promise<Fields | null> };
  customerVipStatus: { get: () => Promise<Fields | null> };
  pointsProducts: {
    purchase: (id: Value, options: Fields) => Promise<Value>;
  };
  preload?: (names: string[]) => Promise<Value> | undefined;
  referralSettings?: { get: () => Promise<Value> };
  rewardFulfillments: { get: () => Promise<Value> };
}
type Host = Window & {
  loadSmileSdk?: () => void;
  Smile?: Smile;
  SmileUI?: { openPanel: (options?: Fields) => void };
};
const host = (): Host => window;

export interface Reward {
  data: Fields;
  description: string;
  id: string;
  image: string;
  name: string;
  points: number;
  /** The points that the customer can choose to spend. */
  range?:
    | { least: number; most: number; step: number; worth: number }
    | undefined;
  /** The name of what the customer gets. */
  title: string;
  /** What stands for a range that is not complete. */
  words: string;
  isVariable: boolean;
}
const pick = (rewards: Reward[], order: 1 | -1) =>
  rewards.toSorted(
    (first, second) => order * (first.points - second.points)
  )[0];

export interface Customer {
  isMember: boolean;
  points: number;
  referral: string;
  rewards: string;
  tier: { image: string; name: string } | undefined;
}
export interface Coupons {
  active: Fields[];
  expired: Fields[];
  used: Fields[];
}

const readOwnReward = (item: Fields, provider: string): Reward => {
  const name = textOf(item.name) ?? "";
  const text = textOf(item.description) ?? "";
  const points = numberOf(item.amount) ?? 0;
  return {
    data: {
      name,
      pointsPrice: points,
      pointsProduct: { id: Number(idOf(item.id)) },
    },
    description:
      provider === "yotpo" &&
      item.discountType === "variable" &&
      /\{\{[^}]+\}\}/u.test(text)
        ? ""
        : text,
    id: idOf(item.id),
    image: "",
    isVariable: false,
    name,
    points,
    title: name,
    words: "",
  };
};

const readSmileReward = (data: Fields): Reward => {
  const product = fieldsOf(data.pointsProduct);
  const reward = fieldsOf(product.reward);
  const points = numberOf(data.pointsPrice) ?? 0;
  const step = numberOf(product.variablePointsStep);
  const worth = numberOf(product.variablePointsStepRewardValue);
  const isVariable = product.exchangeType === "variable";
  return {
    data,
    description: textOf(reward.description) ?? "",
    id: idOf(product.id),
    image: textOf(reward.imageSvg) || textOf(reward.imageUrl) || "",
    isVariable,
    name: textOf(data.name) ?? "",
    points,
    range:
      isVariable && step && worth
        ? {
            least: numberOf(product.variablePointsMin) ?? step,
            most: numberOf(product.variablePointsMax) ?? 0,
            step,
            worth,
          }
        : undefined,
    title: textOf(reward.name) ?? "",
    words: textOf(product.exchangeDescription) ?? "",
  };
};

const sortCoupons = (items: Fields[]): Coupons => {
  const now = new Date().toISOString();
  const coupons: Coupons = { active: [], expired: [], used: [] };
  for (const { isUsed, ...coupon } of items) {
    const end = textOf(coupon.expiresAt);
    if (isUsed) {
      coupons.used.push(coupon);
    } else if (end && now > end) {
      coupons.expired.push(coupon);
    } else {
      coupons.active.push(coupon);
    }
  }
  return coupons;
};

/** The loyalty program of the store. */
export class Loyalty {
  private readonly hub: Hub;
  private hasReported = false;
  private ready: Promise<null> | undefined;

  constructor(hub: Hub) {
    this.hub = hub;
  }

  get isEnabled() {
    return this.hub.settings.section("loyalty").enabled === true;
  }
  get provider() {
    return this.hub.settings.text("loyalty", "provider") ?? "smile";
  }
  private get isOwn() {
    return own.has(this.provider);
  }

  /** Smile loads on its own time, or when the page asks for it. */
  private whenReady() {
    if (this.ready) {
      return this.ready;
    }
    const { promise, resolve } = Promise.withResolvers<null>();
    this.ready = promise;
    if (this.isOwn) {
      resolve(null);
      return promise;
    }
    const prepare = async () => {
      try {
        await host().Smile?.preload?.(["pointsSettings"]);
      } catch {
        // The program works without these settings.
      }
      resolve(null);
    };
    const load = () => host().loadSmileSdk?.();
    const { signal } = this.hub;
    document.addEventListener(
      "smile-js-initialized",
      () => {
        void prepare();
      },
      {
        signal,
      }
    );
    document.addEventListener("smile-lite-loaded", load, { signal });
    if (host().Smile) {
      void prepare();
    } else {
      load();
    }
    return promise;
  }

  private ask(name: string, read: (smile: Smile) => Promise<Value>) {
    return this.hub.store.keyed(`loyalty ${name}`, async () => {
      await this.whenReady();
      const { Smile: smile } = host();
      return smile && !this.isOwn && this.hub.session.token
        ? read(smile)
        : undefined;
    });
  }
  /** Loads until the program can answer. */
  private get start() {
    return this.ask("start", () => Promise.resolve(true));
  }
  private get customerQuery() {
    return this.ask("customer", async (smile) => {
      const customer = smile.customer?.current();
      if (!customer) {
        return null;
      }
      const [wallet, status] = await Promise.all([
        smile.customerPointsWallet.get(),
        smile.customerVipStatus.get().catch(() => null),
      ]);
      return {
        pointsBalance: wallet?.balance ?? 0,
        referralUrl: customer.referralUrl,
        state: customer.state,
        vipTier: status?.vipTier,
      };
    });
  }
  private get rewardQuery() {
    return this.ask("rewards", (smile) => smile.customerPointsProducts.get());
  }
  private get couponQuery() {
    return this.ask("coupons", (smile) => smile.rewardFulfillments.get());
  }
  private get referralQuery() {
    return this.ask("referral", async (smile) =>
      smile.referralSettings
        ? (await smile.referralSettings.get()) !== null
        : true
    );
  }

  /** The data that pages about the program show. */
  get queries() {
    return this.isOwn
      ? [this.hub.store.get("profile")]
      : [this.customerQuery, this.rewardQuery, this.referralQuery];
  }
  get isLoading() {
    return this.queries.some(({ status }) => status === "loading");
  }

  private get data() {
    return fieldsOf(this.hub.store.profile.loyaltyData);
  }

  get customer(): Customer | undefined {
    if (this.isOwn) {
      const { loyaltyData } = this.hub.store.profile;
      const { data } = this;
      return loyaltyData
        ? {
            isMember: true,
            points: numberOf(data.pointsBalance) ?? 0,
            referral: textOf(data.referralUrl) ?? "",
            rewards: textOf(data.rewardsUrl) ?? "",
            tier: textOf(data.vipTier)
              ? { image: "", name: textOf(data.vipTier) ?? "" }
              : undefined,
          }
        : undefined;
    }
    const reply = this.customerQuery.data;
    const data = fieldsOf(reply);
    const tier = fieldsOf(data.vipTier);
    return reply
      ? {
          isMember: data.state === "member",
          points: numberOf(data.pointsBalance) ?? 0,
          referral: textOf(data.referralUrl) ?? "",
          rewards: "",
          tier: data.vipTier
            ? { image: "", name: textOf(tier.name) ?? "" }
            : undefined,
        }
      : undefined;
  }

  get rewards(): Reward[] {
    return this.isOwn
      ? listOf(this.data.redemptionOptions)
          .filter(isPresent)
          .map((item) => readOwnReward(fieldsOf(item), this.provider))
      : listOf(this.rewardQuery.data).map((item) =>
          readSmileReward(fieldsOf(item))
        );
  }

  /** The dearest reward that the points are enough for, and the one above. */
  get nearest() {
    if (this.isOwn) {
      const [best, next] = [
        this.data.bestRedemptionOption,
        this.data.nextRedemptionOption,
      ].map((item) =>
        item ? readOwnReward(fieldsOf(item), this.provider) : undefined
      );
      return { best, next };
    }
    const balance = this.customer?.points ?? 0;
    return {
      best: pick(
        this.rewards.filter(({ points }) => points <= balance),
        -1
      ),
      next: pick(
        this.rewards.filter(({ points }) => points > balance),
        1
      ),
    };
  }

  get hasReferrals() {
    return this.isOwn || this.referralQuery.data !== false;
  }

  /** Smile draws its pictures in the color that it is given. */
  picture(address: string) {
    const color = this.hub.settings.text("button", "color") ?? "#000000";
    return address && !this.isOwn
      ? `${address}?color=${encodeURIComponent(color)}`
      : address;
  }
  get couponPicture() {
    return this.isOwn ? undefined : this.picture(couponIcon);
  }

  get hasPanel() {
    return !this.isOwn;
  }
  // oxlint-disable-next-line class-methods-use-this -- The program owns its panel.
  openPanel(link: string) {
    host().SmileUI?.openPanel({ deep_link: link });
  }

  async redeem({ data, id }: Reward, points?: number) {
    const { client, store } = this.hub;
    if (this.isOwn) {
      await client.askAsMember("loyalty/redeem", {
        body: { redemption_option_id: Number(id) },
        method: "POST",
      });
    } else {
      await host().Smile?.pointsProducts.purchase(
        fieldsOf(data.pointsProduct).id,
        points === undefined ? {} : { pointsToSpend: points }
      );
      void this.couponQuery.refresh();
    }
    void store.get("coupons").refresh();
    void store.get("profile").refresh();
  }

  /** The coupons that the customer bought with points. */
  get coupons(): Coupons {
    if (!this.isEnabled || this.hub.session.standing !== "member") {
      return sortCoupons([]);
    }
    if (this.isOwn) {
      return sortCoupons(
        listOf(this.data.redeemedRewards)
          .map(fieldsOf)
          .map((item) => ({
            code: item.couponCode,
            description: item.description,
            discountAmount: item.amount || 0,
            expiresAt: item.expiresAt,
            id: item.id,
            isUsed: item.redeemed,
            name: item.name,
          }))
      );
    }
    return sortCoupons(
      listOf(this.couponQuery.data)
        .map(fieldsOf)
        .filter(({ fulfillmentStatus }) => fulfillmentStatus !== "cancelled")
        .map((item) => ({
          code: item.code,
          description: item.termsAndConditions ?? null,
          expiresAt: item.expiresAt,
          id: idOf(item.id),
          imgUrl: item.imageUrl,
          isUsed: item.usedAt,
          name: item.name,
        }))
    );
  }
  get couponQueries() {
    if (!this.isEnabled || this.hub.session.standing !== "member") {
      return [];
    }
    return this.isOwn
      ? [this.hub.store.get("profile")]
      : [this.start, this.couponQuery];
  }
  get couponsAreLoading() {
    const [first, ...rest] = this.couponQueries;
    return this.isOwn || first?.status === "ready"
      ? [first, ...rest].some((query) => query?.status === "loading")
      : false;
  }

  /** Count once that the program works. */
  report() {
    if (!this.hasReported) {
      this.hasReported = true;
      this.hub.reporter.measure(
        "kservice-customer-hub",
        "customerHubLoyaltyProviderLoaded",
        { loyalty_provider: this.provider }
      );
    }
  }
}
