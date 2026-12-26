import type { Engine } from "./engine.js";
import type { Message } from "./messages.js";

export type TransformerPipeline = "general" | "metadata";
/** Change, add or drop messages. The function receives its own copy. */
export type TransformerFunction = (
  messages: Message[]
) => Message[] | Promise<Message[]>;
/** Heap's older form of a transformer. */
export interface Transformer {
  getTarget: (pipeline: string) => Transformer | undefined;
  name: string;
  transform: (messages: Message[]) => Message[];
  /** Takes over delivery when it exists, as in Heap. */
  transformAndRelay?: (messages: Message[], pipeline: string) => void;
  transformFn: (messages: Message[]) => Message[];
}
export interface CustomStep {
  isAsync: boolean;
  name: string;
  relay?: Transformer["transformAndRelay"];
  run: TransformerFunction;
}

const names: TransformerPipeline[] = ["general", "metadata"];
export const isTransformerPipeline = (
  name: string
): name is TransformerPipeline => names.some((known) => known === name);

/** The functions of a page that see messages before Heap receives them. */
export class Transformers {
  readonly #engine: Engine;
  readonly #steps = new Map<string, CustomStep[]>();
  constructor(engine: Engine) {
    this.#engine = engine;
  }
  add(step: CustomStep, pipeline: TransformerPipeline = "general") {
    const steps = this.of(pipeline);
    if (steps.some(({ name }) => name === step.name)) {
      return;
    }
    this.#steps.set(pipeline, [...steps, step]);
    this.#engine.telemetry.sample(
      100,
      "registered custom transformer",
      step.name
    );
  }
  of(pipeline: string): readonly CustomStep[] {
    return this.#steps.get(pipeline) ?? [];
  }
  /** Heap removes a transformer from the pipeline of events only. */
  remove(name: string) {
    this.#steps.set(
      "general",
      this.of("general").filter((step) => step.name !== name)
    );
  }
  reset() {
    this.#steps.clear();
  }
}
