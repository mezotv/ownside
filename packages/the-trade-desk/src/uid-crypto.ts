const curve = { name: "ECDH", namedCurve: "P-256" };

export const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text), (character) => character.codePointAt(0) ?? 0);
export const toBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""));

/** The base64 form of SHA-256, which UID uses instead of hex. */
export const hashIdentifier = async (identifier: string) => {
  const bytes = new TextEncoder().encode(identifier);
  return toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
};

/** Decrypt a reply that starts with its 12-byte initialization vector. */
export const decryptReply = async (key: CryptoKey, reply: string) => {
  const bytes = fromBase64(reply);
  const plain = await crypto.subtle.decrypt(
    { iv: bytes.slice(0, 12), name: "AES-GCM" },
    key,
    bytes.slice(12)
  );
  return new TextDecoder().decode(plain);
};

export const importSecret = (secret: string) =>
  crypto.subtle.importKey("raw", fromBase64(secret), "AES-GCM", false, [
    "decrypt",
  ]);

/** Encrypt one message for the operator. The same key decrypts its answer. */
export const sealFor = async (
  serverKey: string,
  message: string,
  timestamp: number
) => {
  const pair = await crypto.subtle.generateKey(curve, false, ["deriveKey"]);
  const operator = await crypto.subtle.importKey(
    "spki",
    fromBase64(serverKey),
    curve,
    false,
    []
  );
  const key = await crypto.subtle.deriveKey(
    { name: "ECDH", public: operator },
    pair.privateKey,
    { length: 256, name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
  const encoder = new TextEncoder();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = await crypto.subtle.encrypt(
    {
      additionalData: encoder.encode(JSON.stringify([timestamp])),
      iv,
      name: "AES-GCM",
    },
    key,
    encoder.encode(message)
  );
  const publicKey = await crypto.subtle.exportKey("spki", pair.publicKey);
  return {
    iv: toBase64(iv),
    key,
    payload: toBase64(new Uint8Array(payload)),
    publicKey: toBase64(new Uint8Array(publicKey)),
  };
};
