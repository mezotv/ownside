const edge = 30;
const throttle = 100;
const upward = 100;

/** Notice a visitor who is about to leave the page. */
export const watchExit = (
  onExit: () => void,
  mobile: boolean,
  signal: AbortSignal
) => {
  if (mobile) {
    let { scrollY } = window;
    let last = 0;
    window.addEventListener(
      "scroll",
      () => {
        const time = Date.now();
        if (time - last < throttle) {
          return;
        }
        last = time;
        if (scrollY - window.scrollY > upward) {
          onExit();
        }
        ({ scrollY } = window);
      },
      { passive: true, signal }
    );
    window.addEventListener("blur", onExit, { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          onExit();
        }
      },
      { signal }
    );
    return;
  }
  let inside = false;
  let last = 0;
  window.addEventListener(
    "mousemove",
    ({ clientY }) => {
      const time = Date.now();
      if (time - last < throttle) {
        return;
      }
      last = time;
      if (clientY > edge) {
        inside = true;
      } else if (inside) {
        onExit();
      }
    },
    { signal }
  );
};
