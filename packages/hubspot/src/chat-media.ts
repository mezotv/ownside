import { every } from "@ownside/core/client";

const largest = 10_485_760;
/** The most pixels that a picture of the page may have. */
const mostPixels = 5_184_000;
/** The size of the file that a data address holds. */
const bytesOf = (address: string) =>
  Math.ceil((3 * (address.length - address.indexOf(",") - 1)) / 4);

const breakLines = (
  pen: CanvasRenderingContext2D,
  text: string,
  width: number
) => {
  const lines: string[] = [];
  let line = "";
  for (const letter of text) {
    if (line && pen.measureText(line + letter).width > width) {
      lines.push(line);
      line = "";
    }
    line += letter;
  }
  return line ? [...lines, line] : lines;
};
/** Draw the picture, and the address of the page below it. */
const draw = (video: HTMLVideoElement, width: number, height: number) => {
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d");
  if (!pen) {
    return canvas;
  }
  const padding = 16;
  const letterSize = Math.max(12, height * 0.018);
  const lineHeight = letterSize + 6;
  const font = `500 ${letterSize}px ui-monospace, Menlo, Consolas, monospace`;
  pen.font = font;
  const lines = breakLines(pen, location.href, width - 2 * padding);
  const bar = lines.length * lineHeight + padding;
  canvas.width = width;
  canvas.height = height + bar;
  pen.drawImage(video, 0, 0, width, height);
  pen.fillStyle = "#141414";
  pen.fillRect(0, height, width, bar);
  pen.fillStyle = "#ffffff";
  // A canvas forgets its font when its size changes.
  pen.font = font;
  pen.textBaseline = "top";
  for (const [index, line] of lines.entries()) {
    pen.fillText(line, padding, height + padding / 2 + index * lineHeight);
  }
  return canvas;
};
const encode = (video: HTMLVideoElement) => {
  const { videoHeight, videoWidth } = video;
  const scale = Math.min(1, Math.sqrt(mostPixels / (videoHeight * videoWidth)));
  const width = Math.round(videoWidth * scale);
  const height = Math.round(videoHeight * scale);
  const canvas = draw(video, width, height);
  const exact = canvas.toDataURL("image/png");
  if (bytesOf(exact) <= largest) {
    return exact;
  }
  const compressed = canvas.toDataURL("image/jpeg", 0.85);
  const size = bytesOf(compressed);
  if (size <= largest) {
    return compressed;
  }
  const rest = Math.sqrt(largest / size);
  return draw(
    video,
    Math.round(width * rest),
    Math.round(height * rest)
  ).toDataURL("image/jpeg", 0.85);
};

/** Ask the visitor for a picture of the page. The browser shows the question. */
export const capturePage = async () => {
  try {
    const wanted: DisplayMediaStreamOptions & { preferCurrentTab: boolean } = {
      preferCurrentTab: true,
      video: { displaySurface: "browser" },
    };
    const stream = await navigator.mediaDevices.getDisplayMedia(wanted);
    try {
      const video = document.createElement("video");
      video.srcObject = stream;
      await video.play();
      const dataUrl = encode(video);
      const type = dataUrl.startsWith("data:image/jpeg") ? "jpg" : "png";
      return { dataUrl, fileName: `${document.title}-${Date.now()}.${type}` };
    } finally {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
  } catch {
    // The visitor declined, or the browser cannot do this.
  }
};

const loudness = (analyser: AnalyserNode) => {
  const samples = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) {
    sum += sample * sample;
  }
  return Math.min(1, Math.sqrt(sum / samples.length));
};
/** Tell how loud the visitor speaks. The chat draws a wave with it. */
export const listenToVoice = async (
  signal: AbortSignal,
  hear: (level: number) => void
) => {
  if (!("MediaRecorder" in window)) {
    return false;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1 },
    });
    const stop = () => {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    };
    if (signal.aborted) {
      stop();
      return false;
    }
    signal.addEventListener("abort", stop, { once: true });
    const sound = new AudioContext();
    signal.addEventListener("abort", () => sound.close(), { once: true });
    void sound.resume();
    const analyser = sound.createAnalyser();
    analyser.fftSize = 2048;
    sound.createMediaStreamSource(stream).connect(analyser);
    every(signal, 75, () => hear(loudness(analyser)));
    return true;
  } catch {
    // The visitor declined, or there is no microphone.
    return false;
  }
};
