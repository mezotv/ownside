const uuid = "[\\da-f]{8}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{12}";
const wholeUuid = new RegExp(`^${uuid}$`, "iu");
const lastUuid = new RegExp(`(?:^|[^\\da-f])(?<id>${uuid})$`, "iu");
const pixelPrefix = "default-pixel-form-";
const hubspotPrefix = "hsForm_";
const marketoPrefix = "mktoForm_";

export const isUuid = (text: string) => wholeUuid.test(text);
/** The ID that Default gives a form of its own catalog. */
export const pixelId = (id: string) => pixelPrefix + id;
export const isPixelId = (id: string) =>
  id.trim().toLowerCase().startsWith(pixelPrefix);
export const uuidOf = (id: string) => {
  const rest = isPixelId(id) ? id.trim().slice(pixelPrefix.length) : "";
  return isUuid(rest) ? rest.toLowerCase() : undefined;
};
/** Read an ID that an account or a page wrote as `data-default-form-id`. */
export const parseStamp = (text: string | null | undefined) => {
  const id = text?.trim() ?? "";
  const found = isPixelId(id) ? uuidOf(id) : uuidOf(pixelId(id));
  return found && pixelId(found);
};

/** The form's own ID in the ones that HubSpot's embeds use. */
export const hubspotId = (id: string) => {
  const text = id.trim();
  const isEmbed = text.toLowerCase().startsWith(hubspotPrefix.toLowerCase());
  const rest = isEmbed
    ? text.slice(hubspotPrefix.length).replace(/_\d+$/u, "")
    : text;
  const last = isEmbed ? undefined : lastUuid.exec(rest)?.groups?.id;
  return (isUuid(rest) ? rest : last)?.toLowerCase();
};
export const marketoNumber = (id: string | null | undefined) =>
  /^mktoForm_(?<number>\d+)/iu.exec(id?.trim() ?? "")?.groups?.number;
/** Marketo's API names forms by a number alone. */
export const isBare = (id: string, kind: string | null | undefined) =>
  kind === "marketo" && /^\d+$/u.test(id.trim());
export const marketoId = (value: number | string) => {
  const text = String(value).trim();
  return /^\d+$/u.test(text) ? marketoPrefix + text : undefined;
};
const isMarketo = (id: string, kind: string | null | undefined) =>
  isBare(id, kind) || marketoNumber(id) !== undefined;

/** One spelling for the ID of a Marketo form. */
export const marketoName = (id: string, kind?: string | null) => {
  const text = id.trim();
  const number = marketoNumber(text) ?? (isBare(text, kind) ? text : undefined);
  return number ? marketoPrefix + number : text;
};
/** One spelling for the IDs of forms from HubSpot and Marketo. */
export const canonicalId = (id: string, kind?: string | null) => {
  const text = id.trim();
  if (isMarketo(text, kind)) {
    return marketoName(text, kind);
  }
  const found = isPixelId(text) ? undefined : hubspotId(text);
  const isHubspot =
    kind === "hubspot" ||
    isUuid(text) ||
    /^(?:hsForm_|hs_form_target_widget_)/iu.test(text) ||
    new RegExp(`^${uuid}-${uuid}$`, "iu").test(text);
  return found && isHubspot ? found : text;
};
/** Other spellings under which Default can know a form. */
export const spellings = (id: string, kind?: string | null) => {
  const text = id.trim();
  if (!text) {
    return [];
  }
  if (isMarketo(text, kind)) {
    return [...new Set([text, marketoName(text, kind)])];
  }
  const found = isPixelId(text) ? undefined : hubspotId(text);
  return found ? [...new Set([text, found, hubspotPrefix + found])] : [text];
};
type Id = string | null | undefined;
/** Whether two IDs name one form. Two missing IDs do as well. */
export const isSameForm = (left: Id, right: Id) => {
  if ((left ?? null) === (right ?? null)) {
    return true;
  }
  const number = marketoNumber(left) ?? marketoNumber(right);
  if (number) {
    return marketoNumber(left) === marketoNumber(right);
  }
  if (!left || !right || isPixelId(left) || isPixelId(right)) {
    return false;
  }
  const found = hubspotId(left);
  return found !== undefined && found === hubspotId(right);
};
/** A test for IDs that contain another ID, or nothing if that says too little. */
export const similarTo = (id: string, kind?: string | null) => {
  if (isPixelId(id)) {
    return;
  }
  const other = canonicalId(id, kind);
  const number = marketoNumber(id) ?? marketoNumber(other);
  if (number) {
    return new RegExp(`^mktoForm_${number}(?:\\D|$)`, "iu");
  }
  const found = hubspotId(id) ?? hubspotId(other);
  return found
    ? new RegExp(`(?:^|[^\\da-f])${found}(?:_\\d+)?$`, "iu")
    : undefined;
};
