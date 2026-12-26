const digest = /^[a-f0-9]{64}$/iu;
export const isSha256 = (value: string) => digest.test(value);

export const sha256 = async (value: string) => {
  const bytes = new TextEncoder().encode(value);
  const result = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(result), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
};

export const hashUnlessDigest = (value: string) =>
  isSha256(value) ? Promise.resolve(value.toLowerCase()) : sha256(value);

// Browsers restrict randomUUID and subtle to secure contexts, but expose getRandomValues.
export const randomId = () => {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) % 16) + 64;
  bytes[8] = ((bytes[8] ?? 0) % 64) + 128;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
