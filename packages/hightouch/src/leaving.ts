/** Follow whether the page is on its way out. */
export const watchLeaving = (signal: AbortSignal) => {
  let leaving = false;
  window.addEventListener(
    "pagehide",
    ({ isTrusted }) => {
      leaving ||= isTrusted;
    },
    { capture: true, signal }
  );
  window.addEventListener(
    "pageshow",
    () => {
      leaving = false;
    },
    { signal }
  );
  return () => leaving;
};
