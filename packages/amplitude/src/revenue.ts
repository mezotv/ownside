import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isValidRecord } from "./identify.js";

export const RevenueProperty = Object.freeze({
  RECEIPT: "$receipt",
  RECEIPT_SIG: "$receiptSig",
  REVENUE: "$revenue",
  REVENUE_CURRENCY: "$currency",
  REVENUE_PRICE: "$price",
  REVENUE_PRODUCT_ID: "$productId",
  REVENUE_QUANTITY: "$quantity",
  REVENUE_TYPE: "$revenueType",
});

/** The details of one purchase. */
export class Revenue {
  readonly #details: Fields = {
    [RevenueProperty.REVENUE_PRICE]: 0,
    [RevenueProperty.REVENUE_PRODUCT_ID]: "",
    [RevenueProperty.REVENUE_QUANTITY]: 1,
  };
  #properties: Fields = {};

  setProductId(productId: string) {
    return this.#set(RevenueProperty.REVENUE_PRODUCT_ID, productId);
  }
  setQuantity(quantity: number) {
    return quantity > 0
      ? this.#set(RevenueProperty.REVENUE_QUANTITY, quantity)
      : this;
  }
  setPrice(price: number) {
    return this.#set(RevenueProperty.REVENUE_PRICE, price);
  }
  setRevenueType(type: string) {
    return this.#set(RevenueProperty.REVENUE_TYPE, type);
  }
  setCurrency(currency: string) {
    return this.#set(RevenueProperty.REVENUE_CURRENCY, currency);
  }
  setRevenue(revenue: number) {
    return this.#set(RevenueProperty.REVENUE, revenue);
  }
  setReceipt(receipt: string) {
    return this.#set(RevenueProperty.RECEIPT, receipt);
  }
  setReceiptSig(signature: string) {
    return this.#set(RevenueProperty.RECEIPT_SIG, signature);
  }
  setEventProperties(properties: Fields) {
    try {
      const copy = parseFields(JSON.stringify(properties));
      if (copy && isValidRecord(copy)) {
        this.#properties = copy;
      }
    } catch {
      // Circular data cannot be sent.
    }
    return this;
  }
  getEventProperties(): Fields {
    return { ...this.#properties, ...this.#details };
  }

  #set(name: string, value: string | number) {
    this.#details[name] = value;
    return this;
  }
}
