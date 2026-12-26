const count = (signs: readonly boolean[]) => signs.filter(Boolean).length;

/** Recognize the engine by its features, because bots change the user agent. */
export const engineOf = () => {
  const { vendor } = navigator;
  if (
    count([
      "webkitPersistentStorage" in navigator,
      "webkitTemporaryStorage" in navigator,
      vendor.startsWith("Google"),
      "webkitResolveLocalFileSystemURL" in window,
      "BatteryManager" in window,
      "webkitMediaStream" in window,
      "webkitSpeechGrammar" in window,
    ]) >= 5
  ) {
    return "chromium";
  }
  if (
    count([
      "ApplePayError" in window,
      "CSSPrimitiveValue" in window,
      "Counter" in window,
      vendor.startsWith("Apple"),
      "getStorageUpdates" in navigator,
      "WebKitMediaKeys" in window,
    ]) >= 4
  ) {
    return "webkit";
  }
  return count([
    "buildID" in navigator,
    "MozAppearance" in document.documentElement.style,
    "onmozfullscreenchange" in window,
    "mozInnerScreenX" in window,
    "CSSMozDocumentRule" in window,
    "CanvasCaptureMediaStream" in window,
  ]) >= 4
    ? "gecko"
    : "unknown";
};

const kinds = [
  ["edg/", "edge"],
  ["trident", "internet_explorer"],
  ["msie", "internet_explorer"],
  ["wechat", "wechat"],
  ["firefox", "firefox"],
  ["opera", "opera"],
  ["opr", "opera"],
  ["chrome", "chrome"],
  ["safari", "safari"],
] as const;
/** The browser that the user agent names. */
export const kindOf = () => {
  const agent = navigator.userAgent.toLowerCase();
  return kinds.find(([part]) => agent.includes(part))?.[1] ?? "unknown";
};

export const isAndroid = () => {
  const engine = engineOf();
  if (engine === "chromium") {
    const connection =
      "connection" in navigator ? navigator.connection : undefined;
    return (
      count([
        !("SharedWorker" in window),
        connection instanceof EventTarget && "ontypechange" in connection,
        !("sinkId" in HTMLMediaElement.prototype),
      ]) >= 2
    );
  }
  return (
    engine === "gecko" &&
    count([
      "onorientationchange" in window,
      "orientation" in window,
      /android/iu.test(navigator.appVersion),
    ]) >= 2
  );
};
