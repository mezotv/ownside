import { capturePolicy } from "./capture-policy.js";
import { formIdentity } from "./form-identity.js";
import { formMatcher } from "./form-matching.js";
import { formRouter } from "./form-routes.js";
import { formKnowledge } from "./known-forms.js";
import { pageSubmitter } from "./page-submit.js";
import type { Runtime } from "./runtime.js";
import type { DisplayMode, FormFilter } from "./settings.js";

interface FormKitOptions {
  filter: () => FormFilter;
  mode: () => DisplayMode;
  runtime: Runtime;
}
/** Create what every listener for forms needs to name and send them. */
export const formKit = ({ filter, mode, runtime }: FormKitOptions) => {
  const { context, diagnostics, style, trees, visit } = runtime;
  const knowledge = formKnowledge();
  const matcher = formMatcher(knowledge, diagnostics);
  const policy = capturePolicy(visit.wire, diagnostics);
  const router = formRouter(filter, visit.wire);
  return {
    identity: formIdentity({ knowledge, matcher, policy, style, trees }),
    knowledge,
    matcher,
    policy,
    router,
    submitter: pageSubmitter({ context, mode, policy, router }),
  };
};
export type FormKit = ReturnType<typeof formKit>;
