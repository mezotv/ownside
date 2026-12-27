import { observeHistory } from "@ownside/core/navigation";

/** Routers change the title after the address. */
const titleDelay = 1000;

/** Report a changed path once its title had time to follow, and a restored page. */
export const observePages = (on: {
  address: () => void;
  restore: () => void;
  route: () => void;
}) => {
  let path = location.pathname;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arrive = () => {
    timer = undefined;
    on.route();
  };
  const move = () => {
    on.address();
    if (path === location.pathname) {
      return;
    }
    path = location.pathname;
    clearTimeout(timer);
    timer = setTimeout(arrive, titleDelay);
  };
  const show = ({ persisted }: PageTransitionEvent) => {
    if (!persisted) {
      return;
    }
    // Some clients reset themselves during this event, so wait for the next task.
    if (timer === undefined) {
      setTimeout(on.restore, 0);
    } else {
      clearTimeout(timer);
      timer = setTimeout(arrive, 0);
    }
  };
  const undo = observeHistory(window.history, move);
  window.addEventListener("popstate", move);
  window.addEventListener("pageshow", show);
  return {
    dispose() {
      undo();
      window.removeEventListener("popstate", move);
      window.removeEventListener("pageshow", show);
      clearTimeout(timer);
      timer = undefined;
    },
    /** Whether the view of a changed path is still to come. */
    isMoving: () => timer !== undefined,
  };
};
