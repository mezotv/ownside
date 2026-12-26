export const LEVEL = { debug: 1, info: 2, warning: 3 } as const;

/** Send a message to the debug listeners that Insider supports on the page. */
export const debug = (
  message: string,
  level?: (typeof LEVEL)[keyof typeof LEVEL],
  detail?: string
) => {
  window.postMessage(
    {
      level,
      message: [`[INSIDER] ${message}`, detail || ""],
      type: "insider:debug:log",
    },
    "*"
  );
};
