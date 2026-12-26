import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { buildCarousel } from "../carousel.js";
import type { Hub, PageContext } from "../context.js";
import {
  bone,
  box,
  card,
  emptyPage,
  heading,
  paragraph,
  picture,
} from "../parts.js";
import { drawStars } from "../rating.js";

/** The reviews that the customer can still write come first. */
const readRequests = ({ store }: Hub) => {
  const { data } = store.get("reviews");
  const requests = listOf(
    Array.isArray(data) ? data : fieldsOf(data).reviewRequests
  ).map(fieldsOf);
  return requests.toSorted(
    (first, second) =>
      Number(Boolean(first.reviewSummary)) -
        Number(Boolean(second.reviewSummary)) ||
      Date.parse(textOf(second.createdAt) ?? "") -
        Date.parse(textOf(first.createdAt) ?? "")
  );
};

const drawRequest = (hub: Hub, request: Fields, className?: string) => {
  const { say } = hub;
  const summary = fieldsOf(request.reviewSummary);
  const isProduct = Boolean(request.productExternalId);
  const name = textOf(request.productName);
  return card(
    [
      box(
        "k-pad",
        box(
          "k-row k-gap-12 k-card-line k-start",
          box(
            "k-grow",
            paragraph(
              "large",
              request.reviewSummary
                ? say("customerHub.reviews.card.yourReview")
                : say("customerHub.reviews.card.newReviewHeading_Rv3Qm", {
                    reviewType: isProduct ? "product" : "store",
                  })
            ),
            name ? paragraph("normal", name) : undefined
          ),
          isProduct
            ? picture(textOf(request.productImageUrl), "", "k-picture")
            : undefined
        ),
        drawStars(numberOf(summary.rating) ?? 0)
      ),
    ],
    {
      className,
      onClick: request.iframeUrl
        ? () =>
            hub.go(`/reviews/${encodeURIComponent(textOf(request.key) ?? "")}`)
        : undefined,
    }
  );
};

/** What the customer bought and can review. */
export const buildReviews = ({ hub, live }: PageContext) => {
  const query = hub.store.get("reviews");
  return live([query], (signal) => {
    const requests = readRequests(hub);
    const [first] = requests;
    if (!first) {
      return [];
    }
    if (requests.length === 1) {
      return [drawRequest(hub, first)];
    }
    const { controls, track } = buildCarousel(
      hub.say,
      signal,
      requests.map((request) => drawRequest(hub, request, "k-order"))
    );
    return [
      box(
        "k-stack k-gap-16",
        box(
          "k-section-bar",
          heading(4, hub.say("customerHub.reviews.section.title")),
          controls
        ),
        track
      ),
    ];
  });
};

/** Klaviyo's own page for writing a review, which asks this one for the session. */
export const buildReview = (context: PageContext) => {
  const { hub, live, parts, setTitle } = context;
  const { say, session, store } = hub;
  setTitle(say("customerHub.reviews.pageTitle_Xh8Kd"));
  const query = store.get("reviews");
  let frame: HTMLIFrameElement | undefined;
  let origin = "";
  window.addEventListener(
    "message",
    ({ data, origin: sender, source }: MessageEvent) => {
      if (!frame || sender !== origin || source !== frame.contentWindow) {
        return;
      }
      if (fieldsOf(data).type === "ready-for-auth") {
        const { token } = session;
        if (token) {
          frame.contentWindow?.postMessage(
            { token, type: "auth-token" },
            origin
          );
        }
      } else if (data === "close") {
        hub.back();
      } else if (data === "submitted" || data === "deleted") {
        void query.refresh();
      }
    },
    { signal: context.signal }
  );
  return live([query], () => {
    if (query.status === "loading") {
      return [box("k-body", bone(400))];
    }
    const request = readRequests(hub).find(({ key }) => key === parts[0]);
    const address = textOf(request?.iframeUrl) ?? "";
    if (!URL.canParse(address) || new URL(address).protocol !== "https:") {
      frame = undefined;
      return [
        emptyPage(
          undefined,
          say("customerHub.titles.empty"),
          say("customerHub.reviews.notFound_Qm3Yz")
        ),
      ];
    }
    const target = new URL(address);
    target.searchParams.set("hideCloseButton", "true");
    ({ origin } = target);
    if (frame?.src !== target.href) {
      frame = element("iframe", {
        class: "k-frame k-whole",
        src: target.href,
        title: say("customerHub.reviews.section.title"),
      });
    }
    return [frame];
  });
};
