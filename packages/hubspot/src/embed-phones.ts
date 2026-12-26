import { wholeNumberOf } from "./embed-numbers.js";
import { countryChoices, dialCodeOf } from "./forms-countries.js";

/**
 * How each country writes its phone numbers after the plus sign. Numbers stand for
 * so many digits, and everything else for itself.
 */
const masks = `
2-2-3-4: AF RO ZA KR LK
3(3)3-3: AL AO BG CD CZ GE GH KG LU PY RW SK UG
3-2-3-4: DZ CG GQ ET NA PS PT SA SN RS SS SD TJ TZ AE UZ ZM
1(3)3-4: AS AI AG BS BB BM VG KY DM DO GD GU JM MS MP KN LC VC SX TT TC
3-3-3: AD FO NF KP SR
2(3)3-4: AR AT CO EG GR IR VE
3-2-3-3: AM BD BW KH CI HR CY GN LA LV LR LY MK MC ME MZ NP OM SI TG TN
3-3-4: AW BZ IO BN BQ CW EE GY MV MH MU FM NR PW PA TL
2 3 3 3: AU ES
3-2-3-2-2: AZ
3-4-4: BH CM HN KW MO MT MD NI QA TW
3(2)3-2-2: BY UA
2 3 2 2 2: BE
3-2-2-4: BJ BF BI CF ML MR MN NE SZ
3-1-3-3: BT ER LB SC SO YE
3-1-3-4: BO EC IL LS TM
3-2-4: BA NC WS WF
2-2-5-4: BR
1 (3) 3-4: CA PR VI US
3(3)2-2: CV GM
3-2-2-2-2: TD DJ
2-1-4-4: CL
2 10: CN
3-2-5: KM FJ ST
3-2-3: CK KI
3 4-4: CR SV GT HT
2-1-3-4: CU
2 2 2 2 2: DK
3-5: FK SB TO TV VU
3 2 4 4: FI
2 1 2 2 2 2: FR
3-5-4: GF RE
3-2-2-2: PF GL
3-1-2-2-2: GA
2 3 7: DE
3-3-5: GI
3-1-6: GW ZW
3 4 4: HK
2(2)3-3: HU
3 3 4: IS
2 5-5: IN
2-2-3-2: ID
3(3)3-4: IQ LI
3 2 7: IE
2 3 6: IT
2 3 2 4: JP
3-1-4-4: JO MW
1 3 3-2-2: KZ RU
3-3-6: KE
3-3-3-3: XK
3(3)2-3: LT PG
3-2-2-5: MG
2 2-4-4: MY
3(3)2-2-2: MQ
2-2-2-4: MX
3-2-4-3: MA SY
2-3-3: MM
2 2 8: NL
2 1 3 4: NZ
3-2-3-2: NG
3-4: NU TK
2 3 2 3: NO
2 3-7: PK
2(3)3-3: PE
2 3 4: PH
2 3-3-3: PL
3-4-6: SM
3-2-6: SL
2 4-4: SG
2 2 3 2 2: SE CH
2-2-3-3: TH
2 3 3 2 2: TR
2 3 3 4: GB
3-1-3-2-2: UY
2 2 4 4: VA
2-2-4-3: VN
`;
const maskOf = new Map(
  masks
    .trim()
    .split("\n")
    .flatMap((line) => {
      const [mask = "", countries = ""] = line.split(": ");
      return countries.split(" ").map((country) => [country, mask] as const);
    })
);
/** Shorter numbers of some countries are written in another way. */
const shorter = new Map([
  ["AE", [{ digits: 11, mask: "3-1-3-4" }]],
  [
    "BR",
    [
      { digits: 10, mask: "2-4-4" },
      { digits: 12, mask: "2-2-4-4" },
    ],
  ],
]);
/** Countries with the same calling code. The first one counts for all its numbers. */
const areas = new Map([
  [
    "CA",
    "204 236 249 250 289 306 343 365 387 403 416 418 431 437 438 450 506 514 519 548 579 581 587 604 613 639 647 672 705 709 742 778 780 782 807 819 825 867 873 902 905",
  ],
  ["DO", "809 829 849"],
  ["PR", "787 939"],
]);
const leading = new Set(["US", "RU", "IT", "CW", "GP"]);

export const phoneOf = (text: string) => text.replaceAll(/[^+\d]/gu, "");
const digitsOf = (text: string) => text.replaceAll(/\D/gu, "");
const regions = new Map(
  [...areas].flatMap(([country, list]) =>
    list
      .split(" ")
      .map((area) => [dialCodeOf(country) + area, country] as const)
  )
);
/** The first country of each calling code. */
const owners = () => {
  const found = new Map<string, string>();
  for (const { value } of countryChoices()) {
    const code = dialCodeOf(value);
    if (!areas.has(value) && (!found.has(code) || leading.has(value))) {
      found.set(code, value);
    }
  }
  return found;
};
let owned: ReturnType<typeof owners> | undefined;
/** The country that a number belongs to. The longest calling code counts. */
export const countryOf = (phone: string) => {
  owned ??= owners();
  const region = regions.get(phone.slice(0, 5));
  if (region) {
    return region;
  }
  for (let length = 5; length > 1; length -= 1) {
    const country = owned.get(phone.slice(0, length));
    if (country) {
      return country;
    }
  }
};
/** Whether a text is a calling code, which says nothing about the visitor. */
export const isDialCode = (text: string) => {
  owned ??= owners();
  return owned.has(phoneOf(text));
};
export const firstWithCode = (code: string) =>
  countryChoices().find(({ value }) => dialCodeOf(value) === code)?.value;

/** Write a number as its country does. More digits than usual follow at the end. */
export const formatPhone = (phone: string, country: string | undefined) => {
  let rest = digitsOf(phone);
  const mask =
    shorter.get(country ?? "")?.find(({ digits }) => digits >= rest.length)
      ?.mask ?? maskOf.get(country ?? "");
  if (rest.length === 1 || !mask) {
    return `+${rest}`;
  }
  let written = "+";
  for (const { 0: piece } of mask.matchAll(/\d+|\D/gu)) {
    if (!rest) {
      break;
    }
    const size = wholeNumberOf(piece);
    written += Number.isNaN(size) ? piece : rest.slice(0, size);
    rest = Number.isNaN(size) ? rest : rest.slice(size);
  }
  return written + rest;
};
/** Where the caret stands after so many digits of a number. */
export const caretAfter = (written: string, digits: number) => {
  let left = digits;
  let index = 0;
  while (index < written.length && left > 0) {
    if (/\d/u.test(written.charAt(index))) {
      left -= 1;
    }
    index += 1;
  }
  return digits === 0 ? Math.min(1, written.length) : index;
};
export const flagOf = (country: string) =>
  country &&
  String.fromCodePoint(
    ...[...country].map((letter) => (letter.codePointAt(0) ?? 0) + 127_397)
  );
