import { record } from "@ownside/replay/record";

import type { PageRecorder } from "./browsing.js";

/** Record the page for an operator with the choices of Crisp's own recorder. */
export const pageRecorder: PageRecorder = {
  record: (emit) =>
    record({
      emit,
      maskAllInputs: true,
      maskTextSelector: "[data-browsing-ignore]",
      sampling: { input: "last", mousemove: 200, scroll: 300 },
    }).stop,
};
