import { quietly } from "@ownside/core/async";
import { fieldsOf } from "@ownside/core/values";

import { formContext } from "./context.js";
import type { FormKit } from "./form-kit.js";
import { preconnect } from "./preconnect.js";
import { formRoutes } from "./protocol.js";
import type { Runtime } from "./runtime.js";
import { followEmailFields } from "./sdk-fields.js";
import type { InteractionOptions } from "./settings.js";
import { pageLocation } from "./visit.js";

interface FormsSdkOptions {
  kit: FormKit;
  runtime: Runtime;
  /** The part of the page whose email fields are followed. */
  scope: ParentNode | undefined;
}
/** Do what Default's Forms SDK does by itself: no page views and no submissions. */
export const startFormsSdk = ({ kit, runtime, scope }: FormsSdkOptions) => {
  const { signal, visit } = runtime;
  const { session, visitor } = visit;
  const { allowed, endpoint, formsEndpoint } = runtime.hosts();
  preconnect([endpoint, formsEndpoint, ...allowed], signal);
  runtime.askCapability();
  const start = async () => {
    await quietly(visitor.load());
    if (signal.aborted) {
      return;
    }
    session.start();
    session.reveal();
    if (scope) {
      followEmailFields(kit, scope, signal);
    }
    void runtime.refreshStyle(false);
    void runtime.resumeHandoff(false);
    visit.wire.started();
  };
  void start();
  return {
    marketingGranted() {
      session.requestReveal();
      session.reveal();
    },
  };
};

/** Send what the page says about a field, and keep Default's answer for the submission. */
export const recordInteraction = async (
  { context: { visit, warmups } }: Runtime,
  options: InteractionOptions
) => {
  const {
    eventType = "focusout",
    fieldName,
    fieldType = "email",
    fieldValue,
    formId,
    formName,
    formType = "html",
    pixelFormId,
  } = options;
  if (!visit.consent.state.analytics) {
    return;
  }
  const request = visit.wire.ask(
    formRoutes.interaction,
    {
      form_id: formId || undefined,
      form_name: formName || undefined,
      form_type: formType,
      interaction: { eventType, fieldName, fieldType, fieldValue },
      location: pageLocation(),
      pixel_form_id: pixelFormId || undefined,
      responses: { ...fieldsOf(options.responses), [fieldName]: fieldValue },
      ...formContext(visit),
    },
    { explicit: true }
  );
  const read = async () => {
    const answer = await request;
    return answer?.body;
  };
  await warmups.follow(
    { id: formId, kind: formType, name: formName, pixelFormId },
    { isEmail: fieldType === "email", name: fieldName },
    read()
  );
};
