/** The binary messages of a call: a header of 16 bytes and then the sound. */
export type VoiceCodec = "opus" | "pcm16";
export interface VoiceFrame {
  kind: "down" | "silence" | "up";
  packets: Uint8Array[];
  replay: boolean;
  sequence: number;
  timestamp: number;
  turn: number;
}

const version = 1;
const kinds = ["up", "down", "silence"] as const;
const headerSize = 16;
export const frameLimits = { bytes: 16_384, packets: 10 };
/** 20 ms of 16-bit sound at 16 kHz. */
export const pcmPacketSize = 640;

const pack = (codec: VoiceCodec, packets: readonly Uint8Array[]) => {
  const prefix = codec === "opus" ? 2 : 0;
  const size = packets.reduce((sum, item) => sum + item.length + prefix, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const packet of packets) {
    if (prefix > 0) {
      view.setUint16(offset, packet.length);
    }
    bytes.set(packet, offset + prefix);
    offset += prefix + packet.length;
  }
  return bytes;
};

const unpackOpus = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const packets: Uint8Array[] = [];
  let offset = 0;
  while (offset + 2 <= bytes.length) {
    const size = view.getUint16(offset);
    const end = offset + 2 + size;
    if (size === 0 || end > bytes.length) {
      return;
    }
    packets.push(bytes.slice(offset + 2, end));
    offset = end;
  }
  return offset === bytes.length ? packets : undefined;
};
const unpackPcm = (bytes: Uint8Array) =>
  bytes.length % pcmPacketSize === 0
    ? Array.from({ length: bytes.length / pcmPacketSize }, (_item, index) =>
        bytes.slice(index * pcmPacketSize, (index + 1) * pcmPacketSize)
      )
    : undefined;

export const encodeFrame = (codec: VoiceCodec, frame: VoiceFrame) => {
  const payload = pack(codec, frame.packets);
  const bytes = new Uint8Array(headerSize + payload.length);
  const view = new DataView(bytes.buffer);
  bytes[0] = version;
  bytes[1] = kinds.indexOf(frame.kind) + 1;
  bytes[2] = frame.replay ? 1 : 0;
  view.setUint32(4, frame.sequence);
  view.setUint32(8, frame.timestamp);
  view.setUint32(12, frame.turn);
  bytes.set(payload, headerSize);
  return bytes;
};

/** Read a frame with sound from the agent. Anything else is not allowed. */
export const decodeFrame = (
  codec: VoiceCodec,
  buffer: ArrayBuffer
): VoiceFrame | undefined => {
  const bytes = new Uint8Array(buffer);
  if (bytes.length <= headerSize || bytes.length > frameLimits.bytes) {
    return;
  }
  const view = new DataView(buffer);
  const kind = kinds[(bytes[1] ?? 0) - 1];
  const replay = bytes[2] ?? 0;
  const payload = bytes.subarray(headerSize);
  const packets = codec === "opus" ? unpackOpus(payload) : unpackPcm(payload);
  const frame = {
    sequence: view.getUint32(4),
    timestamp: view.getUint32(8),
    turn: view.getUint32(12),
  };
  const isValid =
    bytes[0] === version &&
    replay <= 1 &&
    bytes[3] === 0 &&
    frame.sequence === 0 &&
    frame.timestamp > 0 &&
    frame.turn > 0;
  if (
    !isValid ||
    kind !== "down" ||
    !packets ||
    packets.length === 0 ||
    packets.length > frameLimits.packets
  ) {
    return;
  }
  return { ...frame, kind, packets, replay: replay === 1 };
};
