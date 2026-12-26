const mostTracked = 250;

const readStyle = (style: CSSStyleDeclaration) =>
  new Map([...style].map((name) => [name, style.getPropertyValue(name)]));
const finalStyle = (element: Element, { effect, playbackRate }: Animation) => {
  if (
    !(effect instanceof KeyframeEffect) ||
    !(element instanceof HTMLElement || element instanceof SVGElement)
  ) {
    return;
  }
  const keyframes = effect.getKeyframes();
  const { direction, fill } = effect.getTiming();
  const isForward = playbackRate > 0;
  const isReversed =
    direction === "reverse" || direction === "alternate-reverse";
  const frame = isForward === isReversed ? keyframes[0] : keyframes.at(-1);
  const wanted = isForward ? "forwards" : "backwards";
  if (!frame || (fill !== wanted && fill !== "both")) {
    return;
  }
  const styles = readStyle(element.style);
  const ignored = new Set(["composite", "computedOffset", "easing", "offset"]);
  for (const [name, value] of Object.entries(frame)) {
    if (!ignored.has(name)) {
      styles.set(
        name.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`),
        String(value)
      );
    }
  }
  return `${[...styles].map(([name, value]) => `${name}: ${value}`).join("; ")};`;
};

/** Report the look that a finished animation leaves on an element. */
export const createAnimations = (
  report: (element: Element, style: string) => void,
  warn: (message: string) => void
) => {
  const tracked = new Set<Animation>();
  let hasWarned = false;
  const follow = async (element: Element, animation: Animation) => {
    tracked.add(animation);
    try {
      await animation.finished;
      const style = finalStyle(element, animation);
      if (style !== undefined) {
        report(element, style);
      }
    } catch {
      // A cancelled animation leaves nothing behind.
    } finally {
      tracked.delete(animation);
    }
  };
  return {
    track(element: Element) {
      if (tracked.size > mostTracked) {
        return;
      }
      for (const animation of element.getAnimations()) {
        if (!tracked.has(animation)) {
          void follow(element, animation);
        }
      }
      if (tracked.size > mostTracked && !hasWarned) {
        hasWarned = true;
        warn(
          "LogRocket: Exceeded maximum tracked animations limit. Some animation effects may not be captured."
        );
      }
    },
  };
};
export type Animations = ReturnType<typeof createAnimations>;
