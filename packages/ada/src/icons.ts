const namespace = "http://www.w3.org/2000/svg";
/** Line drawings on a grid of 24. */
const drawings = {
  attach:
    "M8 12.500V7a4 4 0 0 1 8 0v9a4.500 4.500 0 0 1-4.500 4.500M8 12v4.500a2.500 2.500 0 0 0 5 0V8",
  back: "M14.500 6.500 9 12l5.500 5.500",
  bubble:
    "M12 4c5 0 9 3.300 9 7.500S17 19 12 19c-1.100 0-2.200-.2-3.200-.500L4 20.500l1.300-4.200A7 7 0 0 1 3 11.500C3 7.300 7 4 12 4z",
  close: "m5.500 5.500 13 13m0-13-13 13",
  document: "M13.500 4H7v16h10V7.500zm0 0v3.500H17M9.500 12h5m-5 3.500h5",
  down: "M12 5v14m-6-6 6 6 6-6",
  download: "M12 4v11m-4.500-4.500L12 15l4.500-4.500M4 15v4.500h16V15",
  end: "M6 6h12v12H6z",
  error:
    "M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zm-3 5.500 6 6m0-6-6 6",
  external: "M7 17 17 7M8.500 7H17v8.500",
  forward: "M9.500 6.500 15 12l-5.500 5.500",
  globe:
    "M4 6h10M9 3.500V6m3 0c-1 4-4 7-8 9m2-6c1 2.500 3.500 4.500 6 5.500m0 6L16.500 10 21 20.500M13.500 17h6",
  image: "M4 6h16v12H4zm0 9 4.500-4 4 3.500L15 12l5 4M9 9.500h.01M3 4l18 17",
  lock: "M6 11h12v9H6zm2.500 0V8a3.500 3.500 0 0 1 7 0v3",
  mail: "M3.500 5.500h17v13h-17zm0 1.500 8.500 6 8.500-6",
  menu: "M12 5.500h.01M12 12h.01M12 18.500h.01",
  microphone:
    "M12 3.500a2.500 2.500 0 0 1 2.500 2.500v5a2.500 2.500 0 0 1-5 0V6A2.500 2.500 0 0 1 12 3.500zM6 11a6 6 0 0 0 12 0m-6 6v3.500",
  microphoneOff:
    "M4 4l16 16M9.500 9.500V11a2.500 2.500 0 0 0 4 2m1-3V6a2.500 2.500 0 0 0-4.800-1M6 11a6 6 0 0 0 9.500 4.900M18 11a6 6 0 0 1-.500 2.400M12 17v3.500",
  minimize: "M5 12h14",
  muted: "M4 9.500v5h3.500L12 18V6L7.500 9.500zm12 .5 4 4m0-4-4 4",
  person:
    "M12 5a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zm-6.500 14c0-3 3-5 6.500-5s6.500 2 6.500 5z",
  retry:
    "M5 12a7 7 0 0 1 12-5l2 2m0-4.500V9h-4.500M19 12a7 7 0 0 1-12 5l-2-2m0 4.500V15h4.500",
  send: "M12 18V6m-5 5 5-5 5 5",
  sound:
    "M4 9.500v5h3.500L12 18V6L7.500 9.500zm11.500 0a4 4 0 0 1 0 5M18 7a7.500 7.500 0 0 1 0 10",
  unlock: "M6 11h12v9H6zm2.500 0V8a3.500 3.500 0 0 1 6.800-1.200",
  voice: "M4.500 10.500v3M8 7.500v9M12 4.500v15M16 8.500v7M19.500 10.500v3",
  warning:
    "M10.300 4.600 3 17.200A2 2 0 0 0 4.700 20h14.600a2 2 0 0 0 1.700-2.800L13.700 4.600a2 2 0 0 0-3.400 0zM12 9v4m0 3.500h.01",
} as const;
export type IconName = keyof typeof drawings;

const filled = new Set<IconName>(["bubble", "end", "person"]);

export const icon = (name: IconName) => {
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("i", `i-${name}`);
  if (filled.has(name)) {
    svg.classList.add("filled");
  }
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", drawings[name]);
  svg.append(path);
  return svg;
};
