import { Amplitude } from "./amplitude.js";

/** `amplitude.AmplitudeBrowser`: clients that a page creates stop with the installation. */
export const boundClient = (
  signal: AbortSignal,
  onCreate: (client: Amplitude) => void
): typeof Amplitude =>
  class AmplitudeBrowser extends Amplitude {
    constructor() {
      super(signal);
      onCreate(this);
    }
  };
