import type {
  EventFields,
  Field,
  StandardEvents,
  StandardName,
} from "./catalog.js";
import type {
  IsName,
  NameRule,
  ReservedEvent,
  ReservedField,
} from "./names.js";
import type { ReplayOptions } from "./replay.js";
import type { Outcome, Purpose, Vendor } from "./vendor.js";

type Simplify<Type> = { [Key in keyof Type]: Type[Key] };
type SplitsUnion<Type, Whole = Type> = Type extends Type
  ? [Whole] extends [Type]
    ? false
    : true
  : never;
/** One member that does not cover the others is enough. */
export type IsUnion<Type> = true extends SplitsUnion<Type> ? true : false;

// ---------- Custom events ----------

type ValueOf<Kind> = Kind extends readonly (infer Allowed)[]
  ? Allowed
  : Kind extends { readonly optional: readonly (infer Allowed)[] }
    ? Allowed
    : Kind extends `string${string}`
      ? string
      : Kind extends `number${string}`
        ? number
        : boolean;
type OptionalKeys<Fields> = {
  [Key in keyof Fields]: Fields[Key] extends
    | `${string}?`
    | { readonly optional: readonly string[] }
    ? Key
    : never;
}[keyof Fields];
type DataOf<Fields> = Simplify<
  {
    -readonly [Key in Exclude<keyof Fields, OptionalKeys<Fields>>]: ValueOf<
      Fields[Key]
    >;
  } & {
    -readonly [Key in OptionalKeys<Fields>]?: ValueOf<Fields[Key]> | undefined;
  }
>;
export interface AnyEvent {
  readonly fields: EventFields;
  readonly shareWith: readonly string[];
}
/** Invariant, so that a conditional declaration stays a visible union. */
export interface CustomEvent<
  in out Fields extends EventFields,
  in out Shared extends string,
> {
  readonly fields: Fields;
  readonly shareWith: readonly Shared[];
}
/** Whether a list, or one of its entries, is only known when the page runs. */
type IsOpen<List> = [List] extends [readonly string[]]
  ? IsUnion<List> extends true
    ? true
    : number extends List["length"]
      ? true
      : true extends {
            [Index in keyof List]: string extends List[Index]
              ? true
              : IsUnion<List[Index]>;
          }[number]
        ? true
        : false
  : false;
type AllowedOf<Declared> = Declared extends { readonly optional: infer List }
  ? List
  : Declared;
type CheckFields<Fields> = {
  readonly [Key in keyof Fields]: Key extends ReservedField
    ? `"${Key & string}" is reserved, because a vendor reads it as a setting`
    : IsName<Key> extends false
      ? `"${Key & string}" is not a valid name. ${NameRule}`
      : IsUnion<Fields[Key]> extends true
        ? "Declare one kind here, without a condition"
        : IsOpen<AllowedOf<Fields[Key]>> extends true
          ? "Write the allowed values inline, without a condition"
          : Field;
};
export type CheckEvent<Fields> =
  IsUnion<Fields> extends true
    ? "Pass one fields object, without a condition"
    : CheckFields<Fields>;

// ---------- Vendors ----------

export type Entry = Vendor | false | undefined | null | "";
export type Entries = readonly Entry[];
type NameOf<Listed> = Listed extends Vendor<infer Name> ? Name : never;
export type Names<Vendors extends Entries> = NameOf<Vendors[number]>;
/** Names that are always in the list: one vendor per entry, without a condition. */
type CertainNames<Vendors extends Entries> = {
  [Index in keyof Vendors]: [Vendors[Index]] extends [Vendor]
    ? IsUnion<NameOf<Vendors[Index]>> extends true
      ? never
      : NameOf<Vendors[Index]>
    : never;
}[number];
export type PerVendor<Vendors extends Entries, Result> = Simplify<
  Readonly<Record<CertainNames<Vendors>, Result>> &
    Readonly<
      Partial<Record<Exclude<Names<Vendors>, CertainNames<Vendors>>, Result>>
    >
>;
type Shareable<Vendors extends Entries> = Vendors[number] extends infer Listed
  ? Listed extends Vendor<infer Name, true, "marketing">
    ? Name
    : never
  : never;
type Repeated<
  Vendors extends readonly unknown[],
  Seen = never,
> = Vendors extends readonly [infer First, ...infer Rest]
  ? [Extract<NameOf<First>, Seen>] extends [never]
    ? Repeated<Rest, Seen | NameOf<First>>
    : Extract<NameOf<First>, Seen>
  : never;
export type CheckVendors<Vendors extends Entries> =
  IsUnion<Vendors> extends true
    ? "Pass one list. For an optional vendor, write: condition && vendor()"
    : number extends Vendors["length"]
      ? "Write the vendors inline, so that their names are known"
      : [Repeated<Vendors>] extends [never]
        ? Vendors
        : `"${Repeated<Vendors>}" is listed twice. To choose between two accounts, write: condition ? vendor(a) : vendor(b)`;

type CheckSharing<Declared, Vendors extends Entries> = Declared extends {
  readonly shareWith: readonly (infer Shared extends string)[];
}
  ? [Shared] extends [Shareable<Vendors>]
    ? Declared
    : `Cannot share with "${Exclude<Shared, Shareable<Vendors>>}". It must be a listed marketing vendor that supports custom events.`
  : never;
export type CheckEvents<Events, Vendors extends Entries> =
  IsUnion<Events> extends true
    ? "Pass one events object. Declare every event, also those that you track conditionally"
    : string extends keyof Events
      ? "Write the events inline, so that their names are known"
      : {
          readonly [Name in keyof Events]: Name extends
            | StandardName
            | ReservedEvent
            ? `"${Name & string}" is a standard or reserved event. Choose another name.`
            : IsName<Name> extends false
              ? `"${Name & string}" is not a valid name. ${NameRule}`
              : IsUnion<Events[Name]> extends true
                ? "Declare one event here, without a condition"
                : CheckSharing<Events[Name], Vendors>;
        };

// ---------- track() ----------

export type Catalog<Events> = [Events] extends [undefined]
  ? StandardEvents
  : StandardEvents & {
      [
        Name in keyof Events as Name extends StandardName ? never : Name
      ]: Events[Name] extends { readonly fields: infer Fields }
        ? keyof Fields extends never
          ? Record<string, never>
          : DataOf<Fields>
        : never;
    };
type DataForAll<Events, Name extends keyof Events> = {
  [Key in Name]: (data: Events[Key]) => void;
}[Name] extends (data: infer Data) => void
  ? Data
  : never;
/** Events in a union that need other fields than the data that suits them all. */
type Mismatched<Events, Name extends keyof Events, Data> = {
  [Key in Name]: [keyof Data] extends [keyof Events[Key]] ? never : Key;
}[Name];
/** The data that suits every name in the union. For one name, this is its own data. */
export type DataFor<Events, Name extends keyof Events> =
  IsUnion<Name> extends true
    ? [Mismatched<Events, Name, DataForAll<Events, Name>>] extends [never]
      ? DataForAll<Events, Name>
      : never
    : DataForAll<Events, Name>;
export interface TrackOptions extends ReplayOptions {
  /** Use the same ID on your server to deduplicate. */
  id?: string | undefined;
}
export type TrackArguments<Data> = [Data] extends [never]
  ? [data: never]
  : Record<never, never> extends Data
    ? [data?: Data, options?: TrackOptions]
    : [data: Data, options?: TrackOptions];
export interface Receipt<Vendors extends Entries> {
  /** Empty when no vendor was asked: the event was invalid, or Ownside is disposed. */
  readonly id: string;
  readonly vendors: PerVendor<Vendors, Outcome>;
}

export declare const catalog: unique symbol;
export interface HasCatalog<Events> {
  readonly [catalog]?: Events;
}

export type Choice = "pending" | "granted" | "denied";
export type ConsentChoices = Readonly<Record<Purpose, Choice>>;
