type Format = "gzip" | "deflate" | "deflate-raw";
type Bytes = Uint8Array<ArrayBuffer>;

/** Whether this browser can compress without a bundled library. */
export const canCompress = () => "CompressionStream" in globalThis;

const pipe = async (
  data: string | Bytes,
  stream: CompressionStream | DecompressionStream
): Promise<Bytes> => {
  const body = new Blob([data]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(body).arrayBuffer());
};

export const compress = (data: string | Bytes, format: Format = "gzip") =>
  pipe(data, new CompressionStream(format));

export const decompress = (data: Bytes, format: Format = "gzip") =>
  pipe(data, new DecompressionStream(format));

export const gzip = (data: string | Bytes) => compress(data);

export const gunzip = async (data: Bytes) =>
  new TextDecoder().decode(await decompress(data));

/** Gzip text when supported. Report which encoding the caller must declare. */
export const gzipOrText = async (text: string) => {
  if (canCompress()) {
    try {
      return { body: await gzip(text), encoding: "gzip" as const };
    } catch {
      // Fall back to the original text.
    }
  }
  return { body: text, encoding: undefined };
};

export const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  // Spreading a large array can overflow the call stack.
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCodePoint(...bytes.subarray(offset, offset + 32_768));
  }
  return btoa(binary);
};

export const fromBase64 = (text: string): Bytes =>
  Uint8Array.from(atob(text), (character) => character.codePointAt(0) ?? 0);
