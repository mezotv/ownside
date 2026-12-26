import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { recordsOf } from "./kc-content.js";
import type { DrawingName } from "./kc-drawings.js";
import { drawing } from "./kc-drawings.js";
import { viewAll } from "./kc-items.js";
import { searchField } from "./kc-search-field.js";
import type { Screen, Stage } from "./kc-stage.js";
import {
  accountBody,
  agoOf,
  headerOf,
  onPress,
  outlink,
  subtitleOf,
  textIn,
  titleOf,
} from "./kc-stage.js";

const usualSort = "lastActivityAt";
const sorts = [
  ["Recently Active", usualSort],
  ["Newest First", "createdAt"],
  ["Most Votes", "likes"],
  ["Most Replies", "replyCount"],
] as const;
const types = [
  ["All", "all"],
  ["Idea", "idea"],
  ["Question", "question"],
  ["Discussion", "conversation"],
  ["Article", "article"],
] as const;
const typeDrawings = new Map<string, DrawingName>(
  Object.entries({
    article: "article",
    conversation: "chat",
    idea: "star",
    question: "help",
  } as const)
);
const textsOf = (value: Value) => textOf(value) ?? "";
const amount = (value: Value) => (isNumber(value) ? value : 0);
const emailOf = ({ content }: Stage) => content.person.email || undefined;

/** The picture of a person, or a letter in its place. */
const faceOf = (picture: string) =>
  picture.length > 2
    ? element("img", { alt: "", class: "face", src: picture })
    : element("span", { class: "face" }, picture.slice(0, 1));
const replyOf = (reply: Fields, { settings }: Stage) =>
  element(
    "div",
    { class: "reply" },
    element(
      "div",
      { class: "by" },
      faceOf(textsOf(reply.replyAuthorImage)),
      element("span", {}, textsOf(reply.replyAuthor)),
      element("span", {}, agoOf(textsOf(reply.replyDate)))
    ),
    accountBody(textsOf(reply.replyBody), settings, true)
  );
const statusOf = (value: Value) => {
  const { backgroundColor, status, textColor } = fieldsOf(value);
  if (!status) {
    return null;
  }
  const node = element("span", { class: "status" }, String(status));
  node.style.backgroundColor = textsOf(backgroundColor);
  node.style.color = textsOf(textColor);
  return node;
};
/** The button that likes a post, or votes for an idea. */
const voteOf = (post: Fields, stage: Stage) => {
  const type = textsOf(post.type);
  const verb = type === "idea" ? "Upvote" : "Like";
  let isLiked = Boolean(post.likedByUser);
  let likes = amount(post.totalLikes);
  const words = element("span", {});
  const button = element(
    "button",
    { class: "vote", disabled: !post.userRegistered, type: "button" },
    drawing("like", "like button arrow"),
    words
  );
  const draw = () => {
    words.textContent = `${verb}${isLiked ? "d" : ""} ${likes}`;
    button.ariaPressed = String(isLiked);
  };
  draw();
  onPress(button, () => {
    const vote = { id: String(post.id), isLiked, likes, type };
    stage.requests.vote(vote, emailOf(stage), {
      onAnswer: () => {
        isLiked = !vote.isLiked;
        likes = vote.likes + (isLiked ? 1 : -1);
        draw();
      },
    });
  });
  return button;
};
const postContents = (post: Fields, stage: Stage) => {
  const { author, authorImage, creationDate, html, ideaStatus, title } = post;
  const { settings } = stage;
  const link = textsOf(post.url);
  const replies = recordsOf(post.communityReplies);
  const scroll = element(
    "article",
    { class: "scroll article" },
    accountBody(textsOf(title), settings),
    element("div", { class: "by" }, voteOf(post, stage), statusOf(ideaStatus)),
    element(
      "div",
      { class: "by" },
      faceOf(textsOf(authorImage)),
      element("span", {}, textsOf(author)),
      element("span", {}, `• ${agoOf(textsOf(creationDate))}`)
    ),
    accountBody(textsOf(html), settings, true),
    element("p", {}, `${replies.length} replies`),
    ...replies.map((reply) => replyOf(reply, stage))
  );
  const top = element(
    "button",
    { class: "link", type: "button" },
    "Back to Top"
  );
  onPress(top, () => scroll.scrollTo({ behavior: "smooth", top: 0 }));
  return [
    headerOf(stage, textsOf(post.type), { address: link }),
    scroll,
    element(
      "footer",
      { class: "ends" },
      top,
      outlink(link, "Reply on Community")
    ),
  ];
};
/** Show a post of the community with its replies. */
export const openPost = (item: Fields, search: string, stage: Stage) => {
  const node = element(
    "section",
    { class: "screen" },
    headerOf(stage, textsOf(item.type), { address: textsOf(item.url) })
  );
  stage.push({ kind: "post", node });
  stage.requests.post(item, search, emailOf(stage), stage.actions.refresh, {
    onAnswer: (answer) => {
      const { totalLikes, userRegistered } = item;
      const post = { totalLikes, userRegistered, ...fieldsOf(answer) };
      node.replaceChildren(...postContents(post, stage));
    },
  });
};

const postItem = (post: Fields, stage: Stage) => {
  const type = textsOf(post.type);
  const button = element(
    "button",
    { class: "item", type: "button" },
    element(
      "span",
      { class: "words" },
      element("strong", {}, textsOf(post.title)),
      element("p", {}, textIn(textsOf(post.summary), stage.settings)),
      element(
        "span",
        { class: "facts" },
        element(
          "span",
          {},
          drawing(typeDrawings.get(type) ?? "chat"),
          element("span", {}, type)
        ),
        element(
          "span",
          { "aria-label": "Likes" },
          drawing("like"),
          element("span", {}, String(amount(post.totalLikes)))
        ),
        element(
          "span",
          { "aria-label": "Replies" },
          drawing("comment"),
          element("span", {}, String(amount(post.totalComments)))
        )
      )
    )
  );
  onPress(button, () => openPost(post, "", stage));
  return element("li", {}, button);
};
const choices = (
  title: string,
  options: readonly (readonly [string, string])[],
  chosen: string,
  onChoose: (value: string) => void
) => [
  element("b", {}, title),
  ...options.map(([name, value]) => {
    const button = element(
      "button",
      {
        "aria-selected": String(value === chosen),
        role: "option",
        type: "button",
      },
      name
    );
    onPress(button, () => onChoose(value));
    return button;
  }),
];

const allPosts = (
  first: Fields[],
  title: string,
  stage: Stage,
  isLate = false
): Screen => {
  let posts = first;
  let search = "";
  let sort: string = usualSort;
  let type = "all";
  const list = element("ul", { class: "items whole" });
  const draw = () =>
    list.replaceChildren(
      ...posts
        .filter((post) => type === "all" || post.type === type)
        .map((post) => postItem(post, stage))
    );
  const load = () => {
    const wanted = `${sort} ${search}`;
    stage.requests.posts(search, sort, emailOf(stage), {
      onAnswer: (answer) => {
        if (wanted === `${sort} ${search}`) {
          posts = recordsOf(answer);
          draw();
        }
      },
    });
  };
  const { searchText } = stage.config.search;
  const { node: field } = searchField({
    onChange(text) {
      search = text.trim();
    },
    onSearch: load,
    placeholder: textsOf(fieldsOf(searchText).helpText),
    signal: stage.signal,
  });
  const filter = element("button", {
    "aria-expanded": "false",
    "aria-label": "Filter posts",
    class: "tool",
    type: "button",
  });
  filter.append(drawing("filter"));
  const menu = element("div", { class: "menu", hidden: true, role: "listbox" });
  const close = () => {
    menu.hidden = true;
    filter.ariaExpanded = "false";
  };
  onPress(filter, () => {
    if (!menu.hidden) {
      close();
      return;
    }
    menu.replaceChildren(
      ...choices("Filter Type", types, type, (value) => {
        type = value;
        close();
        draw();
      }),
      ...choices("Sort", sorts, sort, (value) => {
        sort = value;
        close();
        load();
      })
    );
    menu.hidden = false;
    filter.ariaExpanded = "true";
  });
  draw();
  if (isLate) {
    load();
  }
  return {
    kind: "posts",
    node: element(
      "section",
      { class: "screen" },
      headerOf(stage, title),
      element(
        "div",
        { class: "scroll" },
        element("div", { class: "row" }, field, filter, menu),
        list
      )
    ),
  };
};
/** The way to all posts. They load once a person asks for them. */
export const communityCard = (stage: Stage) => {
  const { subtitle, title } = fieldsOf(stage.config.community.cardType);
  const button = element(
    "button",
    { class: "item", type: "button" },
    element(
      "span",
      { class: "words" },
      element("strong", {}, textsOf(title)),
      element("p", {}, textsOf(subtitle))
    )
  );
  onPress(button, () => stage.push(allPosts([], textsOf(title), stage, true)));
  return button;
};
/** The latest posts on the home screen. They load each time it shows. */
export const communityPart = (stage: Stage, viewAllText: string) => {
  const card = fieldsOf(stage.config.community.cardType);
  const title = textsOf(card.title);
  const limit = isNumber(card.numberOfLatestPosts)
    ? card.numberOfLatestPosts
    : undefined;
  const list = element("div", {});
  const node = element(
    "section",
    {},
    titleOf(title),
    subtitleOf(textsOf(card.subtitle)),
    list
  );
  const draw = (posts: Fields[]) => {
    const shown = posts.slice(0, limit);
    list.replaceChildren(
      element(
        "ul",
        { class: "items" },
        ...shown.map((post) => postItem(post, stage))
      )
    );
    if (posts.length > shown.length) {
      const button = viewAll(viewAllText, 0, () =>
        stage.push(allPosts(posts, title, stage))
      );
      list.append(button);
    }
  };
  const onShow = () =>
    stage.requests.posts("", usualSort, emailOf(stage), {
      onAnswer: (answer) => draw(recordsOf(answer)),
    });
  return { node, onShow };
};
