// oxlint-disable class-methods-use-this -- These answer for one kind of store.
import { shopRoutes } from "../shop.js";
import { Shop } from "./shop.js";

/** A store that tells the page its account pages. */
export class RoutedShop extends Shop {
  override get profileLink() {
    return shopRoutes().profile ?? "";
  }
  override get addressLink() {
    return shopRoutes().addresses ?? "";
  }
}
