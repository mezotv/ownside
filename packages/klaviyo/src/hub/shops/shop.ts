// oxlint-disable class-methods-use-this, require-await, typescript/class-literal-property-style -- Each store replaces the answers that it has.
import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import { shopContext } from "../shop.js";
import { LoginError } from "./login-error.js";

export interface Purchase {
  /** The article of the store. */
  article?: string;
  id: string;
  /** Notes that the store keeps with the line of the cart. */
  notes?: Fields;
  plan?: string | undefined;
  quantity: number;
}

export interface CartLine {
  /** What makes the line cheaper, shown or not. */
  discounts: string[];
  id: string;
  image: string;
  link: string;
  offers: string[];
  options: string[];
  originalPrice: number;
  plan?: string | undefined;
  price: number;
  product: string;
  quantity: number;
  title: string;
  variant: string;
}
export interface Cart {
  /** Where the visitor pays, when the store names a page of its own. */
  checkout?: string | undefined;
  codes: { code: string; isValid: boolean }[];
  currency: string;
  lines: CartLine[];
  offers: string[];
  originalTotal: number;
  token: string;
  total: number;
}
export const emptyCart = (currency = "USD"): Cart => ({
  codes: [],
  currency,
  lines: [],
  offers: [],
  originalTotal: 0,
  token: "",
  total: 0,
});

export interface LoginRequest {
  account: string;
  client?: string | undefined;
  /** Whether the store can ask Klaviyo to send a code. */
  sendsCode?: boolean;
  tag?: string | undefined;
  token?: string | undefined;
}

/** What a store does for the hub. This one stands in for stores without a client. */
export class Shop {
  protected readonly signal: AbortSignal;

  constructor(signal: AbortSignal) {
    this.signal = signal;
  }

  get currency() {
    return "USD";
  }
  get cartLink() {
    return "/cart";
  }
  /** Where the visitor finds products. */
  get startLink() {
    return "/collections";
  }
  /** What the visitor searches for on this page of the store. */
  get searchQuery() {
    return "";
  }
  get profileLink() {
    return "";
  }
  get addressLink() {
    return "";
  }
  get logoutLink() {
    return "#";
  }
  get chosenVariant(): string | undefined {
    return undefined;
  }
  get languages(): string[] {
    return ["en-US"];
  }
  orderLink(_store: string, _order: string) {
    return "";
  }
  againLink(_lines: Purchase[]) {
    return "";
  }
  productLink(link: string) {
    return link;
  }
  signOut(signOutPage: string) {
    location.assign(signOutPage);
  }
  async signIn(_request: LoginRequest): Promise<Fields> {
    throw new LoginError(0);
  }
  /** The product as Klaviyo's own services describe one. */
  async readProduct(_link: string): Promise<Fields | undefined> {
    return undefined;
  }
  /** Whether the hub can put products into the cart. */
  get hasCart() {
    return false;
  }
  async clearCart() {
    // There is no cart.
  }
  /**
   * Resolves to whether the page itself shows the new cart. The lines get a mark that
   * tells the store where they come from.
   */
  async add(_lines: Purchase[], _isMarked = true): Promise<boolean> {
    return false;
  }
  /** The cart in the words of the store. */
  async readCartData(): Promise<Fields | undefined> {
    return undefined;
  }
  /** Set how many of each line, by the key of the line. */
  async changeQuantities(_updates: Record<string, number>) {
    // There is no cart.
  }
  /** Keep something with the cart that its order shows too. */
  async noteInCart(_notes: Record<string, string>) {
    // There is no cart.
  }
  /** Draw the cart of the page again. */
  async showCart() {
    // The page shows no cart.
  }
  async readCart() {
    return emptyCart(this.currency);
  }
  async changeLine(_line: string, _quantity: number) {
    return emptyCart(this.currency);
  }
  async applyCode(_code: string) {
    return emptyCart(this.currency);
  }
  /** Which of the codes work for the cart as it is. */
  async checkCodes(_codes: string[]): Promise<Map<string, boolean>> {
    return new Map();
  }
  changeLanguage(_locale: string) {
    // The language of the hub is the one of the page.
  }
}

/** A part of the address behind the question mark. */
export const readParameter = (name: string) =>
  new URLSearchParams(location.search).get(name) ?? "";

export const activeProduct = () => fieldsOf(shopContext().activeProduct);
