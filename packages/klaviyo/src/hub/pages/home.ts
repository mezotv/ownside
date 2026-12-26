import type { PageContext } from "../context.js";
import { bone, box, heading } from "../parts.js";
import { whenReady } from "./kit.js";
import { buildLogin } from "./login.js";
import { buildSections } from "./sections.js";

const welcome = ({ hub }: PageContext) => {
  const { say, store } = hub;
  const { name } = store;
  return name
    ? say("customerHub.titles.forYou", { name })
    : say("customerHub.titles.newUser");
};

export const buildHome = (context: PageContext) => {
  const { hub } = context;
  const { say, session, settings, store } = hub;
  const invitation = () =>
    settings.custom("actionText") ?? say("customerHub.auth.cta.authPage");
  const profile = store.get("profile");
  const top = () => {
    if (session.standing === "guest") {
      return buildLogin(context, { label: invitation() });
    }
    return session.standing === "member"
      ? context.live([profile], () => [
          heading(2, welcome(context), { className: "k-lines" }),
        ])
      : whenReady(
          context,
          profile,
          () => [bone(40)],
          () => [
            buildLogin(context, {
              label: store.name ? welcome(context) : invitation(),
            }),
          ]
        );
  };
  return box(
    "kl-hub-summary",
    box(
      `kl-hub-summary__top${session.standing === "member" ? " k-flush" : ""}`,
      top()
    ),
    buildSections(context)
  );
};
