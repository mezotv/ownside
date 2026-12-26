import type { Fields } from "@ownside/core/values";

const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Read fields from the bits of URL-safe Base64 text. */
const bitReader = (text: string) => {
  const bits = Array.from(text, (character) =>
    Math.max(alphabet.indexOf(character), 0).toString(2).padStart(6, "0")
  ).join("");
  let position = 0;
  const take = (width: number) => {
    const part = bits.slice(position, position + width);
    position += width;
    return part;
  };
  const integer = (width: number) => Number.parseInt(take(width) || "0", 2);
  const flag = () => take(1) === "1";
  const listed = (width: number) =>
    [...take(width)].flatMap((bit, index) => (bit === "1" ? [index + 1] : []));
  const ranges = () =>
    Array.from({ length: integer(12) }).flatMap(() => {
      const ranged = flag();
      const first = integer(16);
      const last = ranged ? integer(16) : first;
      return Array.from(
        { length: Math.max(last - first + 1, 0) },
        (_, index) => first + index
      );
    });
  const fibonacci = () => {
    let sum = 0;
    let [low, high] = [1, 2];
    let previous = false;
    while (position < bits.length) {
      const bit = flag();
      if (bit && previous) {
        break;
      }
      sum += bit ? low : 0;
      [low, high] = [high, low + high];
      previous = bit;
    }
    return sum;
  };
  return {
    flag,
    integer,
    letters: (count: number) =>
      Array.from({ length: count }, () =>
        String.fromCodePoint(integer(6) + 65)
      ).join(""),
    listed,
    ranges,
    /** Section numbers of a GPP header. */
    sections() {
      let last = 0;
      return Array.from({ length: integer(12) }).flatMap(() => {
        const ranged = flag();
        const first = last + fibonacci();
        last = ranged ? first + fibonacci() : first;
        return Array.from(
          { length: last - first + 1 },
          (_, index) => first + index
        );
      });
    },
    time: () => new Date(integer(36) * 100),
    /** A vendor list, stored as bits or as ranges. */
    vendors() {
      const highest = integer(16);
      return flag() ? ranges() : listed(highest);
    },
  };
};
type Reader = ReturnType<typeof bitReader>;

const restrictions = (reader: Reader) =>
  Array.from({ length: reader.integer(12) }, () => ({
    PubRestrictionEntry: reader.ranges(),
    PurposeId: reader.integer(6),
    RestrictionType: reader.integer(2),
  }));
const publisherPurposes = (reader: Reader): Fields | undefined => {
  const consent = reader.listed(24);
  const interest = reader.listed(24);
  const count = reader.integer(6);
  const found: Fields = {
    ...(consent.length > 0 && { PubPurposesConsent: consent }),
    ...(interest.length > 0 && { PubPurposesLITransparency: interest }),
    ...(count > 0 && {
      CustomPurposesConsent: reader.listed(count),
      CustomPurposesLITransparency: reader.listed(count),
      NumCustomPurposes: count,
    }),
  };
  return Object.keys(found).length > 0 ? found : undefined;
};

/** Decode an IAB TCF v2 string. The names are those that AdRoll's `__gpp` exposes. */
const decodeTcf = (text: string): Fields => {
  const [core = "", ...segments] = text.split(".");
  const reader = bitReader(core);
  const version = reader.integer(6);
  const created = reader.time();
  const updated = reader.time();
  const cmpId = reader.integer(12);
  const cmpVersion = reader.integer(12);
  const screen = reader.integer(6);
  const language = reader.letters(2);
  const listVersion = reader.integer(12);
  const policy = reader.integer(6);
  const serviceSpecific = reader.flag();
  const customStacks = reader.flag();
  const features = reader.listed(12);
  const purposes = reader.listed(24);
  const interests = reader.listed(24);
  const purposeOne = reader.flag();
  const country = reader.letters(2);
  const vendors = reader.vendors();
  const vendorInterests = reader.vendors();
  const decoded: Fields = {
    CmpId: cmpId,
    CmpVersion: cmpVersion,
    ConsentLanguage: language,
    ConsentScreen: screen,
    Created: created,
    IsServiceSpecific: serviceSpecific,
    LastUpdated: updated,
    PublisherCC: country,
    PublisherRestrictions: restrictions(reader),
    PurposeConsent: purposes,
    PurposeOneTreatment: purposeOne,
    PurposesLITransparency: interests,
    SpecialFeatureOptIns: features,
    TcfPolicyVersion: policy,
    UseNonStandardStacks: customStacks,
    VendorConsent: vendors,
    VendorLegitimateInterest: vendorInterests,
    VendorListVersion: listVersion,
    Version: version,
    str: text,
  };
  for (const segment of segments) {
    const part = bitReader(segment);
    const type = part.integer(3);
    if (type === 1) {
      const disclosed = part.vendors();
      if (disclosed.length > 0) {
        decoded.DisclosedVendors = disclosed;
      }
    } else if (type === 3) {
      const purposesOfSite = publisherPurposes(part);
      if (purposesOfSite) {
        decoded.PublisherPurposes = purposesOfSite;
      }
    }
  }
  return decoded;
};

/** Decode the retired TCF v1 string, which AdRoll still exposes. */
const decodeTcfV1 = (text: string): Fields => {
  const reader = bitReader(text);
  const version = reader.integer(6);
  const created = reader.time();
  const updated = reader.time();
  const cmpId = reader.integer(12);
  const cmpVersion = reader.integer(12);
  const screen = reader.integer(6);
  const language = reader.letters(2);
  const listVersion = reader.integer(12);
  const purposes = reader.integer(24);
  const highest = reader.integer(16);
  const ranged = reader.flag();
  const byDefault = ranged && reader.flag();
  return {
    CmpId: cmpId,
    CmpVersion: cmpVersion,
    ConsentLanguage: language,
    ConsentScreen: screen,
    Created: created,
    LastUpdated: updated,
    PurposesAllowed: purposes,
    TcfV1Consent: {
      DefaultConsent: byDefault,
      EncodingType: ranged,
      MaxVendorId: highest,
      VendorIds: ranged ? reader.ranges() : reader.listed(highest),
    },
    VendorListVersion: listVersion,
    Version: version,
    str: text,
  };
};

/** What `__cmp` reports of a string: its header, purposes 1 to 24 and highest vendor. */
export const summarizeTcf = (text: string) => {
  const first = text.startsWith("B");
  const purposes = bitReader(text);
  purposes.integer(first ? 132 : 152);
  const vendors = bitReader(text);
  vendors.integer(first ? 156 : 213);
  const allowed = new Set(purposes.listed(24));
  return {
    highest: vendors.integer(16),
    metadata: text.slice(0, 18) + text.slice(20, 22),
    purposes: Object.fromEntries(
      Array.from({ length: 24 }, (_, index) => [
        index + 1,
        allowed.has(index + 1),
      ])
    ),
  };
};

/** Decode a GPP string. Its TCF sections are read. */
export const decodeGpp = (text: string): Fields => {
  const [header = "", ...parts] = text.split("~");
  const reader = bitReader(header);
  const Type = reader.integer(6);
  const Version = reader.integer(6);
  const Sections = reader.sections();
  const sections: Fields = {};
  for (const [index, part] of parts.entries()) {
    if (Sections[index] === 1) {
      sections.tcfeuv1 = decodeTcfV1(part);
    } else if (Sections[index] === 2) {
      sections.tcfeuv2 = decodeTcf(part);
    }
  }
  return { header: { Sections, Type, Version }, sections, str: text };
};

const gppHeaders = new Map([
  ["B", "DBABYA"],
  ["C", "DBABMA"],
]);
/** Wrap a TCF string in GPP, as AdRoll does when it gets no GPP string. */
export const gppFromTcf = (text: string | null | undefined) => {
  const header = gppHeaders.get(text?.charAt(0) ?? "");
  return header && `${header}~${text}`;
};
