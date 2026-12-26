import type { Fields, Value } from "@ownside/analytics-js/values";

type Text = string | null;
/** The parts of a Braze user that events change. */
export interface BrazeUser {
  setCountry: (country: Text) => boolean;
  setCustomUserAttribute: (name: string, value: Value) => boolean;
  setDateOfBirth: (
    year: number | null,
    month: number | null,
    day: number | null
  ) => boolean;
  setEmail: (email: Text) => boolean;
  setEmailNotificationSubscriptionType: (type: string) => boolean;
  setFirstName: (name: Text) => boolean;
  setGender: (gender: Text) => boolean;
  setHomeCity: (city: Text) => boolean;
  setLastName: (name: Text) => boolean;
  setPhoneNumber: (phone: Text) => boolean;
  setPushNotificationSubscriptionType: (type: string) => boolean;
}
/** The parts of the Braze Web SDK that this destination calls. */
export interface BrazeSdk {
  automaticallyShowInAppMessages: () => void;
  changeUser: (id: string) => void;
  getUser: () => BrazeUser | undefined;
  initialize: (apiKey: string, options: Fields) => boolean;
  logCustomEvent: (name: string, properties?: Fields) => boolean;
  logPurchase: (
    productId: string,
    price: number,
    currency: string,
    quantity: number,
    properties?: Fields
  ) => boolean;
  openSession: () => void;
}
