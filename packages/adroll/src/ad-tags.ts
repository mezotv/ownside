import { isFields, isText, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { extendAddress, joinPairs, parseAddress } from "./addresses.js";
import type { Pair } from "./addresses.js";
import type { AdrollGlobals } from "./types.js";

/** Placeholders that an advertising exchange did not fill in. */
const placeholders = new Map([
  ["b", /^\[.*\]$/iu],
  ["g", /^%%.*%%$/iu],
  ["r", /^\$\{.*\}$/iu],
  ["t", /INSERTCLICKTRACKER/u],
  ["x", /^\$\{.*\}$/iu],
]);
const macroNames = [
  "adroll_cpm_macro",
  "adroll_debug_string",
  "adroll_ad_container_version",
  "adroll_url_macro",
  "adroll_c_macro",
  "adroll_subnetwork",
  "adroll_ad_payload",
] as const;

const readDictionary = (value: Value): Fields | undefined => {
  if (!isText(value)) {
    return isFields(value) ? value : undefined;
  }
  if (/^[|$]/u.test(value) || !value) {
    return undefined;
  }
  try {
    return (
      parseFields(value.startsWith("b64:") ? atob(value.slice(4)) : value) ?? {}
    );
  } catch {
    return {};
  }
};

const isLenient = (address?: string) =>
  address ? parseAddress(address).path.includes("lenient") : null;

const given = (name: string, value: Value, text = String(value)): Pair[] =>
  value ? [[name, text]] : [];
const serverAddress = (path: string, secure = true) =>
  `${secure ? "https" : "http"}://d.adroll.com${path}`;
const fileAddress = (path: string, secure = true) =>
  `${secure ? "https://s.adroll.com" : "http://a.adroll.com"}${path}`;

/** Read what an ad tag of AdRoll put into page globals, and build its addresses. */
export const createAdTags = (globals: AdrollGlobals) => {
  const values = (): Fields => {
    const unfilled = placeholders.get(globals.adroll_ext_network ?? "");
    const found: Fields = {};
    for (const name of macroNames) {
      const value = globals[name];
      if (value && !unfilled?.test(String(value))) {
        found[name] = value;
      }
    }
    const notification = globals.adroll_win_notif;
    if (notification && !/^[|$]/u.test(notification)) {
      found.adroll_win_notif = notification;
    }
    const dictionary = readDictionary(globals.adroll_rtb_dict);
    if (dictionary) {
      found.adroll_rtb_dict = dictionary;
    }
    return found;
  };
  const clickPair = (
    macro: string | undefined,
    encoded: boolean,
    emptyAllowed: boolean
  ): Pair[] => {
    if (macro?.startsWith("http")) {
      if (globals.adroll_ext_network === "g") {
        return [["clickurl", encoded ? macro : unescape(macro)]];
      }
      return [["clickurl", encoded ? escape(macro) : macro]];
    }
    return emptyAllowed ? [["clickurl", ""]] : [];
  };
  const macroParameters = (
    macros: Fields,
    address?: string,
    withClick = false,
    encoded = false,
    lenient = false
  ) => {
    const encode = (value: Value) =>
      encoded ? escape(String(value)) : String(value);
    const site = textOf(macros.adroll_url_macro);
    const target = globals.adroll_ad_destination_url;
    const pairs: Pair[] = [
      ...clickPair(
        withClick ? textOf(macros.adroll_c_macro) : undefined,
        encoded,
        lenient && isLenient(address) === true
      ),
      ...(target && !lenient
        ? [
            ...given("desturl", target, encode(target)),
            ...given("s", globals.adroll_ad_destination_url_signature),
          ]
        : []),
      ...given("adroll_network", globals.adroll_ext_network),
      ...given("cpm", macros.adroll_cpm_macro),
      ...given("adroll_subnetwork", macros.adroll_subnetwork),
      ...given("adroll_ad_payload", macros.adroll_ad_payload),
      ...given(
        "debug_string",
        macros.adroll_debug_string,
        encode(macros.adroll_debug_string)
      ),
      ...given(
        "adroll_ad_container_version",
        macros.adroll_ad_container_version,
        encode(macros.adroll_ad_container_version)
      ),
      ...(site
        ? given(
            "site_url",
            site,
            encode(`http://${parseAddress(unescape(site)).host}`)
          )
        : []),
      ...(site && withClick
        ? ([
            ["adroll_width", encode(globals.adroll_width)],
            ["adroll_height", encode(globals.adroll_height)],
          ] satisfies Pair[])
        : []),
      ...given("adroll_insertion_id", globals.adroll_insertion_id),
    ];
    return address ? extendAddress(address, pairs) : joinPairs(pairs);
  };
  const format = (
    address?: string,
    withClick?: boolean,
    encoded?: boolean,
    lenient?: boolean
  ) => macroParameters(values(), address, withClick, encoded, lenient);
  return {
    ad_file_url: (extension?: string, secure?: boolean) => {
      const name = globals.adroll_ad_filename ?? "";
      const file = extension ? `${name.split(".")[0]}${extension}` : name;
      return fileAddress(
        `/a/${name.slice(0, 3)}/${name.slice(3, 6)}/${file}`,
        secure
      );
    },
    ad_request_url: (
      extension: string,
      withClick?: boolean,
      encoded?: boolean,
      lenient?: boolean,
      secure?: boolean
    ) =>
      format(
        serverAddress(
          `/r/${globals.adroll_s_id}/${globals.adroll_a_id}/${globals.adroll_insertion_id}.${extension}`,
          secure
        ),
        withClick,
        encoded,
        lenient
      ),
    ad_servers_url: serverAddress,
    cdn_url: fileAddress,
    click_url: (lenient?: boolean, emptyAllowed?: boolean) =>
      format(
        serverAddress(lenient ? "/click/lenient/" : "/click/", false),
        true,
        true,
        emptyAllowed
      ),
    engage_url: () => format(serverAddress("/event/"), false, true, false),
    format_macros: format,
    is_lenient_click: isLenient,
    macro_url_params: macroParameters,
    macro_values: values,
    roll_crawl_url: () => "https://d.adroll.com/p",
  };
};
