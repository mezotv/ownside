/** Why a button or a coupon did not work. Klaviyo reports each kind in its own way. */
export type ProblemKind = "blocked" | "busy" | "missing" | "other";

/** An error that the form shows to the visitor. */
export class FormProblemError extends Error {
  readonly kind: ProblemKind;

  constructor(kind: ProblemKind, message = "") {
    super(message);
    this.name = "FormProblemError";
    this.kind = kind;
  }
}

const good = [200, 202];

/** Throw for a reply that did not accept the request. A lost connection has the status 0. */
export const expectStatus = (status: number, accepted = good) => {
  if (accepted.includes(status)) {
    return;
  }
  if (status === 429) {
    throw new FormProblemError("busy");
  }
  throw new FormProblemError(
    status === 0 || status === 403 ? "blocked" : "other"
  );
};

export const messages = {
  busy: "Many people are signing up right now. Wait a minute, and then try again.",
  coupon: "This did not work. Try again later.",
  couponBusy:
    "Many people are asking for a coupon right now. Wait a minute, and then try again.",
  submit: "Your answers could not be sent. Try again later.",
};
