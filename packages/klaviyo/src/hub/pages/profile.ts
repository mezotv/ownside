import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import type { PageContext } from "../context.js";
import { box, button, card, cover, heading, paragraph } from "../parts.js";
import { buildLogin } from "./login.js";
import { buildLoyaltyCard, buildReferral } from "./rewards.js";

const isTarget = (link: string) => link !== "" && link !== "#";

const drawCredit = ({ hub }: PageContext, profile: Fields) => {
  const { balance, currency } = fieldsOf(profile.storeCredit);
  return hub.settings.section("storeCredit").enabled === true &&
    currency &&
    Number(balance) > 0
    ? heading(
        4,
        hub.say("customerHub.profile.storeCreditBalance", {
          balance: hub.formatMoney(Number(balance), currency),
        }),
        { className: "k-accent" }
      )
    : undefined;
};

const drawAddresses = ({ hub }: PageContext, profile: Fields) => {
  const { say, settings, shop } = hub;
  const addresses = listOf(profile.savedAddresses).map(fieldsOf);
  if (addresses.length === 0) {
    return;
  }
  const target = shop.addressLink;
  return box(
    "k-addresses",
    box(
      "k-section-bar k-after",
      heading(4, say("customerHub.profile.addresses.title")),
      settings.isShopify && isTarget(target)
        ? button(say("customerHub.profile.addresses.editAddresses"), {
            href: target,
            opensTab: true,
            size: "small",
            variant: "secondary",
          })
        : undefined
    ),
    box(
      "k-stack k-gap-24",
      ...addresses.map((address) =>
        card([
          address.isDefault
            ? box(
                "k-pad",
                paragraph(
                  "normal",
                  say("customerHub.profile.address.default"),
                  { className: "k-default-address" }
                )
              )
            : undefined,
          box(
            "k-pad",
            ...listOf(address.addressLines).map((line) =>
              paragraph("normal", textOf(line) ?? "")
            )
          ),
        ])
      )
    )
  );
};

export const buildProfile = (context: PageContext) => {
  const { hub, live } = context;
  const { account, loyalty, say, session, settings, shop, store } = hub;
  const invitation =
    settings.custom("profileActionText") ?? say("customerHub.auth.cta.profile");
  if (session.standing === "guest") {
    return box(
      "k-page-pad",
      buildLogin(context, { hasLocales: true, label: invitation })
    );
  }
  const query = store.get("profile");
  const isMember = session.standing === "member";
  const hasLoyalty =
    isMember && settings.isShopify && settings.isPersonal && loyalty.isEnabled;
  return live([query], () => {
    if (query.status === "loading") {
      return [cover()];
    }
    const { name, profile } = store;
    const broken = heading(4, say("customerHub.profile.error"));
    let top = [broken];
    if (isMember && query.data && query.status !== "error") {
      const own = textOf(profile.name);
      const email = textOf(profile.email) ?? "";
      top = [
        box(
          "k-stack k-gap-20",
          box(
            "",
            heading(2, own || email),
            own ? heading(4, email) : undefined
          ),
          drawCredit(context, profile),
          hasLoyalty ? buildLoyaltyCard(context) : undefined,
          settings.can("profileEdit")
            ? button(say("customerHub.profile.editAccount"), {
                isFull: true,
                onClick: () => hub.go("/profile/edit"),
                variant: "secondary",
              })
            : undefined
        ),
        ...[drawAddresses(context, profile)].filter(
          (child) => child !== undefined
        ),
      ];
    } else if (!isMember && query.status !== "error") {
      top = [
        buildLogin(context, {
          hasForm: Boolean(name),
          label: name ? say("customerHub.titles.forYou", { name }) : invitation,
        }),
      ];
    }
    const page = shop.profileLink;
    return [
      box(
        "k-page-pad k-stack k-gap-24",
        ...top,
        hasLoyalty
          ? buildReferral(context, "kl-hub-profile__referral-card")
          : undefined,
        box(
          "k-stack k-gap-12",
          (settings.isShopify || settings.store === "sfcc") && isTarget(page)
            ? button(say("customerHub.profile.viewAccount"), {
                href: page,
                isFull: true,
                opensTab: true,
                variant: "secondary",
              })
            : undefined,
          button(say("customerHub.profile.signOut"), {
            isFull: true,
            onClick: () => account.signOut(),
          })
        )
      ),
    ];
  });
};
