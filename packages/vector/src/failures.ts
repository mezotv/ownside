const sampleRate = 0.1;
const longestMessage = 120;
const longestTrace = 1000;
const order = ["name", "message", "stackTrace"];

/** A failed step under the name that LiveConnect gives it, with the step that caused it. */
export class StepError extends Error {
  override readonly name = "StepError";
  readonly step: string;

  constructor(step: string, message: string, cause?: StepError) {
    super(message, { cause });
    this.step = step;
  }
}

const chainOf = (failure: StepError) => {
  const chain = [failure];
  let { cause } = failure;
  while (cause instanceof StepError) {
    chain.push(cause);
    ({ cause } = cause);
  }
  return chain;
};

/** Describe a failure and each of its causes, for one failure in ten. */
export const sampledReports = (failure: StepError) => {
  if (Math.random() > sampleRate) {
    return [];
  }
  const chain = chainOf(failure);
  const messages = chain.map(({ message }) => message.slice(0, longestMessage));
  return chain.map(({ step }, index) =>
    JSON.stringify(
      {
        message: messages[index],
        name: step,
        stackTrace: messages
          .slice(index)
          .join("\ncaused by: ")
          .slice(0, longestTrace),
      },
      order
    )
  );
};
