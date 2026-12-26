import { isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { OpenView } from "./app.js";
import { paths } from "./app.js";
import { createDialogue } from "./dialogue.js";
import { emailError, emailField } from "./email.js";
import { asksAtBeginning } from "./sending.js";

const step = 800;

const entry = (id: string, content: Fields) => ({
  content,
  fromAgent: true,
  id,
  isFirstInDay: false,
  isFirstInGroup: true,
  timestamp: new Date().toISOString(),
});

/** Ask for an address before the first message. */
export const openEmailView: OpenView = (app, state, signal) => {
  const { conversation, texts } = app;
  const dialogue = createDialogue(app, signal);
  const early = asksAtBeginning(app);
  const placement = early ? "beginning" : undefined;
  const intro = texts.app(
    early ? "emailCaptureBeginningIntro" : "requireEmailCaptureIntro"
  );
  let field: string | undefined;
  if (isFields(state.content)) {
    dialogue.shopper(state.content);
  }
  dialogue.wait(step, () => {
    dialogue.agent(intro);
    dialogue.wait(step, () => {
      field = dialogue.agent(
        { type: "field-capture-form" },
        { field: emailField(app), local: true }
      );
      app.emailAsked(placement);
    });
  });
  const finish = () => {
    // The service stores the answered form as a message, which counts once more.
    app.emailTaken();
    if (isFields(state.content)) {
      conversation.send(state.content);
    }
    app.chat.composer.focus();
  };
  return {
    look: "conversation",
    onField(_message, value) {
      if (!field) {
        return;
      }
      const error = emailError(app, value);
      if (error) {
        dialogue.update(field, { field: emailField(app, value, error) });
        return;
      }
      dialogue.remove(field);
      field = undefined;
      dialogue.shopper(value);
      app.setEmail(value);
      app.emailTaken(placement);
      if (early) {
        // The assistant gets the message itself, which carries the address.
        if (isFields(state.content)) {
          conversation.send(state.content);
        }
        app.replace(paths.chat);
        return;
      }
      conversation.notePending();
      app.handOver(
        "require-email-capture-flow",
        {
          botName: app.account.name,
          messageHistory: [
            entry("emailCaptureAgentIntro", { text: intro, type: "text" }),
            entry("emailCaptureAgentAsking", {
              capturedValue: value,
              fieldCaptureTitle: texts.portal("email"),
              fieldCaptureType: "email",
              type: "field-capture-form",
            }),
          ],
          metadata: app.metadata.page({ capturedMail: value }),
        },
        finish
      );
    },
    onText: () => app.go(paths.chat),
    title: "Enter your email",
  };
};
