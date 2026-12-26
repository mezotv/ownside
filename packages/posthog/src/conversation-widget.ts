import { quietly } from "@ownside/core/async";
import { createComposer } from "@ownside/widget/composer";
import { element } from "@ownside/widget/dom";
import { createHost } from "@ownside/widget/host";
import { createLauncher } from "@ownside/widget/launcher";
import { createPanel } from "@ownside/widget/panel";

import type {
  ConversationSettings,
  Message,
  Ticket,
} from "./conversation-records.js";
import { readMessage } from "./conversation-records.js";
import type { VisitorTraits, WidgetState } from "./conversation-state.js";
import { isEmail } from "./conversation-text.js";
import {
  createDetailsForm,
  createMessageView,
  line,
  renderTickets,
  textButton,
} from "./conversation-views.js";

export type ConversationPage = "messages" | "tickets";
type Shown = ConversationPage | "identification" | "restore_request";

const titles: Record<Shown, string> = {
  identification: "Support chat",
  messages: "Support chat",
  restore_request: "Restore conversations",
  tickets: "Conversations",
};
/** Element ID that PostHog's widget uses, so page styles for it keep working. */
const containerId = "ph-conversations-widget-container";
const layer = 2_147_483_644;
const requiredEmail = "Email is required";
const invalidEmail = "Please enter a valid email address";

export interface WidgetActions {
  onBack: () => void;
  onCreate: () => void;
  onIdentify: (traits: VisitorTraits) => void;
  onRequestRestore: (email: string) => Promise<void>;
  onSelect: (id: string) => void;
  onSend: (text: string, traits: VisitorTraits | undefined) => Promise<void>;
  onState: (state: WidgetState) => void;
  onView: (view: ConversationPage | "restore_request") => void;
}
export interface WidgetStart {
  hasIdentity: boolean;
  isIdentified: boolean;
  showsList: boolean;
  state: WidgetState;
  tickets: readonly Ticket[];
  traits: VisitorTraits | undefined;
  view: ConversationPage;
}

const messageOf = (reason: Error | undefined, fallback: string) =>
  reason?.message || fallback;

/** The support chat on the page. The manager owns the protocol. */
export class ConversationWidget {
  readonly #actions: WidgetActions;
  readonly #settings: ConversationSettings;
  readonly #host = createHost({ id: containerId, zIndex: layer });
  readonly #sheet = new CSSStyleSheet();
  readonly #messagesView = createMessageView();
  readonly #form = line("");
  readonly #list = line("");
  readonly #problem = line("problem");
  readonly #resolved: HTMLElement;
  readonly #recover: HTMLElement;
  readonly #launcher: ReturnType<typeof createLauncher>;
  readonly #panel: ReturnType<typeof createPanel>;
  readonly #composer: ReturnType<typeof createComposer>;
  #state: WidgetState = "closed";
  #view: Shown;
  #messages: Message[] = [];
  #tickets: readonly Ticket[];
  #isLoading = false;
  #isResolved = false;
  #hasIdentity: boolean;
  #showsList: boolean;
  #unread = 0;
  #sent = 0;
  #isDisposed = false;
  traits: VisitorTraits | undefined;

  constructor(
    settings: ConversationSettings,
    actions: WidgetActions,
    start: WidgetStart
  ) {
    this.#settings = settings;
    this.#actions = actions;
    this.#tickets = start.tickets;
    this.#hasIdentity = start.hasIdentity;
    this.#showsList = start.showsList;
    this.traits = start.traits;
    const asksFirst =
      settings.requireEmail &&
      !start.hasIdentity &&
      !start.isIdentified &&
      !start.traits?.email;
    this.#view = asksFirst ? "identification" : start.view;
    this.#place(settings.position);
    this.#launcher = createLauncher(this.#host, {
      closeLabel: "Close",
      onToggle: () =>
        this.#setState(this.#state === "open" ? "closed" : "open", true),
      openLabel: "Open chat",
      unreadLabel: (count) => `${count} unread`,
    });
    this.#panel = createPanel(this.#host, {
      backLabel: "Back to conversations",
      closeLabel: "Close",
      onBack: () => this.#goBack(),
      onClose: () => this.#setState("closed", true),
      title: titles[this.#view],
    });
    this.#launcher.element.before(this.#panel.element);
    this.#panel.body.append(this.#messagesView.element, this.#list, this.#form);
    this.#problem.setAttribute("role", "alert");
    this.#panel.footer.append(this.#problem);
    this.#composer = createComposer(this.#panel.footer, {
      attachLabel: "",
      label: "Message",
      onSend: (text) => quietly(this.#send(text)),
      placeholder: settings.placeholder ?? "Type your message...",
      sendLabel: "Send message",
    });
    this.#resolved = line(
      "resolved",
      element("p", {}, "This conversation was resolved."),
      textButton("New conversation", "primary", actions.onCreate)
    );
    this.#recover = line(
      "recover",
      "Don't see your previous tickets? ",
      textButton("Recover them here", "plain", () => this.#askRestore())
    );
    this.#panel.footer.append(this.#resolved, this.#recover);
    if (this.#view === "messages") {
      this.#greet();
    }
    this.#showForm();
    this.#render();
    if (start.state === "open") {
      this.#state = "open";
      this.#launcher.setOpen(true);
      this.#panel.setOpen(true, false);
    }
  }

  #place(position: string) {
    const { dataset } = this.#host.element;
    dataset.side = position.includes("left") ? "left" : "right";
    dataset.edge = position.includes("top") ? "top" : "bottom";
  }
  setTheme(css: string) {
    this.#sheet.replaceSync(css);
    const { root } = this.#host;
    if (!root.adoptedStyleSheets.includes(this.#sheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, this.#sheet];
    }
  }
  /** Return to the page after its own code removed the element. */
  keepAttached() {
    if (!this.#host.element.isConnected) {
      document.body.append(this.#host.element);
    }
  }
  dispose() {
    this.#isDisposed = true;
    this.#composer.dispose();
    this.#panel.dispose();
    this.#launcher.dispose();
    this.#host.dispose();
  }

  open() {
    this.#setState("open", false);
  }
  close() {
    this.#setState("closed", false);
  }
  #setState(state: WidgetState, isVisitor: boolean) {
    if (state === this.#state) {
      return;
    }
    this.#state = state;
    this.#launcher.setOpen(state === "open");
    this.#panel.setOpen(state === "open", isVisitor);
    this.#render();
    this.#scroll();
    this.#actions.onState(state);
  }
  #scroll() {
    const { body } = this.#panel;
    body.scrollTop = body.scrollHeight;
  }

  #render() {
    const isMessages = this.#view === "messages";
    const isList = this.#view === "tickets";
    this.#panel.setHeading(titles[this.#view]);
    this.#panel.setBack(
      this.#view === "restore_request" || (isMessages && this.#showsList)
    );
    this.#messagesView.element.hidden = !isMessages;
    this.#list.hidden = !isList;
    this.#form.hidden = isMessages || isList;
    this.#problem.hidden = !isMessages || !this.#problem.textContent;
    this.#composer.setVisible(isMessages && !this.#isResolved);
    this.#resolved.hidden = !isMessages || !this.#isResolved;
    this.#recover.hidden = this.#hasIdentity || !(isMessages || isList);
    if (isMessages && this.#messagesView.update(this.#messages)) {
      this.#scroll();
    }
    if (isList) {
      this.#list.replaceChildren(
        ...renderTickets(this.#tickets, this.#isLoading, {
          onCreate: this.#actions.onCreate,
          onRestore: () => this.#askRestore(),
          onSelect: this.#actions.onSelect,
        })
      );
    }
  }
  #show(view: ConversationPage | "restore_request") {
    this.#view = view;
    if (view !== "restore_request") {
      this.#form.replaceChildren();
    }
    this.#render();
    this.#actions.onView(view);
  }
  get #start(): ConversationPage {
    return this.#showsList ? "tickets" : "messages";
  }
  #goBack() {
    if (this.#view === "restore_request") {
      this.#show(this.#start);
    } else {
      this.#actions.onBack();
    }
  }

  #showForm() {
    if (this.#view !== "identification") {
      return;
    }
    const { collectName, formDescription, formTitle, requireEmail } =
      this.#settings;
    const form = createDetailsForm({
      description:
        formDescription ??
        "Please provide your details so we can help you better.",
      fields: [
        ...(collectName
          ? [
              {
                autocomplete: "name",
                isOptional: true,
                label: "Name",
                placeholder: "Your name",
                type: "text" as const,
                value: this.traits?.name ?? "",
              },
            ]
          : []),
        {
          autocomplete: "email",
          isOptional: !requireEmail,
          label: "Email",
          placeholder: "you@example.com",
          type: "email",
          value: this.traits?.email ?? "",
        },
      ],
      onSubmit: (values) => {
        const email = values.at(-1) ?? "";
        const name = collectName ? values[0] : this.traits?.name;
        if (!isEmail(email)) {
          form.setProblem(email ? invalidEmail : requiredEmail);
          return;
        }
        this.traits = { ...(name && { name }), email };
        this.#show(this.#start);
        this.#actions.onIdentify(this.traits);
      },
      submit: "Start Chat",
      title: formTitle ?? "Before we start...",
    });
    this.#form.replaceChildren(form.element);
  }
  #askRestore() {
    const form = createDetailsForm({
      description:
        "Don't see your previous conversations? Maybe you use another browser or computer. Enter your email and we will send a secure restore link if matching conversations exist.",
      fields: [
        {
          autocomplete: "email",
          label: "Email",
          placeholder: "you@example.com",
          type: "email",
          value: this.traits?.email ?? "",
        },
      ],
      onSubmit: ([email = ""]) => {
        if (!isEmail(email)) {
          form.setProblem(email ? invalidEmail : requiredEmail);
          return;
        }
        form.setProblem();
        form.setBusy("Sending...");
        const request = async () => {
          try {
            await this.#actions.onRequestRestore(email);
            form.setDone(
              "Check your email for a secure restore link. If an account is found, we sent it."
            );
          } catch (error) {
            form.setProblem(
              messageOf(
                error instanceof Error ? error : undefined,
                "Failed to request restore link"
              )
            );
          } finally {
            form.setBusy();
          }
        };
        quietly(request());
      },
      submit: "Send restore link",
      title: "Restore conversations",
    });
    this.#form.replaceChildren(form.element);
    this.#show("restore_request");
    form.focus();
  }

  #greet() {
    const { greeting } = this.#settings;
    if (greeting) {
      this.#messages = [
        readMessage({
          author_name: "Support",
          author_type: "AI",
          content: greeting,
          created_at: new Date().toISOString(),
          id: "greeting",
        }),
      ];
    }
  }
  async #send(text: string) {
    this.#sent += 1;
    const draft = readMessage({
      author_type: "customer",
      content: text,
      created_at: new Date().toISOString(),
      id: `draft-${this.#sent}`,
    });
    this.#messages = [...this.#messages, draft];
    this.#problem.textContent = "";
    this.#composer.setEnabled(false);
    this.#render();
    try {
      await this.#actions.onSend(text, this.traits);
    } catch (error) {
      this.#messages = this.#messages.filter((item) => item !== draft);
      this.#problem.textContent = messageOf(
        error instanceof Error ? error : undefined,
        "Failed to send message"
      );
    }
    if (!this.#isDisposed) {
      this.#composer.setEnabled(true);
      this.#composer.focus();
      this.#render();
    }
  }

  addMessages(messages: readonly Message[]) {
    const known = new Set(this.#messages.map(({ id }) => id));
    this.#messages = [
      ...this.#messages,
      ...messages.filter(({ id }) => !known.has(id)),
    ];
    this.#render();
  }
  clearMessages(greets = false) {
    this.#messages = [];
    if (greets) {
      this.#greet();
    }
    this.#render();
  }
  setTickets(tickets: readonly Ticket[], showsList: boolean) {
    this.#tickets = tickets;
    this.#showsList = showsList;
    this.#isLoading = false;
    this.#render();
  }
  setLoading() {
    this.#isLoading = true;
    this.#render();
  }
  setResolved(resolved: boolean) {
    this.#isResolved = resolved;
    this.#render();
  }
  setUnread(count: number) {
    if (count !== this.#unread) {
      this.#unread = count;
      this.#launcher.setUnread(count);
    }
  }
  setView(view: ConversationPage) {
    this.#show(view);
  }
  /** Skip the form for a visitor whom the page identified. */
  skipForm() {
    if (this.#view === "identification") {
      this.#show(this.#start);
    }
  }
  setIdentity(hasIdentity: boolean) {
    this.#hasIdentity = hasIdentity;
    if (this.#view === "tickets") {
      this.#render();
    } else {
      this.#show(this.#start);
    }
  }
}
