/** Normalize an address as UID requires. Gmail ignores dots and plus suffixes. */
export const normalizeEmail = (email: string) => {
  const parts = email.trim().toLowerCase().split("@");
  const [name = "", domain = ""] = parts;
  if (parts.length !== 2 || !domain || name.includes(" ")) {
    return;
  }
  const address =
    domain === "gmail.com"
      ? (name.replaceAll(".", "").split("+")[0] ?? "")
      : name;
  return address ? `${address}@${domain}` : undefined;
};

/** Phone numbers must already be in E.164 form. */
export const isNormalizedPhone = (phone: string) =>
  /^\+\d{10,15}$/u.test(phone);

export const isBase64Hash = (hash: string) => {
  try {
    return hash.length === 44 && btoa(atob(hash)) === hash;
  } catch {
    return false;
  }
};
