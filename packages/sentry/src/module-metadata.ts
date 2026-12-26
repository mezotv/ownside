import { objectOf, inspect, member } from "./detail.js";
import type { Detail } from "./detail.js";
import type { SentryEvent, StackFrame } from "./events.js";
import type { Integration } from "./options.js";
import type { StackParser } from "./stack.js";

const framesOfEvent = (event: SentryEvent): StackFrame[] =>
  event.exception?.values?.flatMap(
    ({ stacktrace }) => stacktrace?.frames ?? []
  ) ?? [];

/** Find metadata that a build plugin registered under the stack of each file. */
class MetadataIndex {
  readonly #files = new Map<string, Detail>();
  readonly #read = new Set<string>();
  #update(parser: StackParser) {
    const registered = member(inspect(globalThis), "_sentryModuleMetadata");
    for (const [stack, metadata] of Object.entries<Detail>(
      objectOf(registered)
    )) {
      if (!this.#read.has(stack)) {
        this.#read.add(stack);
        const file = parser(stack).findLast(({ filename }) => filename);
        if (file?.filename) {
          this.#files.set(file.filename, metadata);
        }
      }
    }
  }
  lookUp(parser: StackParser, filename: string) {
    this.#update(parser);
    return this.#files.get(filename);
  }
}

/** Show build metadata on stack frames to callbacks. It is never sent. */
export const moduleMetadataIntegration = (): Integration => ({
  name: "ModuleMetadata",
  setup(client) {
    const index = new MetadataIndex();
    client.on("beforeEnvelope", ([, items]) => {
      for (const [{ type }, payload] of items) {
        if (type === "event") {
          const event: SentryEvent = objectOf(payload);
          for (const frame of framesOfEvent(event)) {
            delete frame.module_metadata;
          }
        }
      }
    });
    client.on("applyFrameMetadata", (event) => {
      if (event.type) {
        return;
      }
      const { stackParser } = client.getOptions();
      for (const frame of framesOfEvent(event)) {
        const metadata =
          frame.filename && !frame.module_metadata
            ? index.lookUp(stackParser, frame.filename)
            : undefined;
        if (metadata) {
          frame.module_metadata = metadata;
        }
      }
    });
  },
});
