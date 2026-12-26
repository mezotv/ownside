import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, listOf } from "@ownside/core/values";

import type { Addresses } from "./addresses.js";
import type { EngagementHost } from "./engagement.js";
import type { HubKey } from "./member-store.js";
import { visitFacts } from "./visit-facts.js";

/** Signs requests for content that only known members may read. */
export interface ContentLogin {
  headers: () => { Authorization: string } | undefined;
  onRejected: (authorization: string) => void;
  /** What a search of the content hub needs, if the visitor may use it. */
  readonly search: HubKey | undefined;
}
export interface CenterHost extends EngagementHost {
  readonly addresses: Addresses;
}
export interface Answering {
  onAnswer: (answer: Value) => void;
  onFailure?: () => void;
}
/** Where something that a person opened was found. */
export interface Finding {
  recommendation?: string | undefined;
  search?: string | undefined;
}
export interface Post {
  id: string;
  isLiked: boolean;
  likes: number;
  type: string;
}
const rejected = 401;

const hubPage = 20;
/** The parts of a result that the search of the content hub looks at. */
const hubFields = [
  "title",
  "first_post",
  "answer",
  "reply",
  "tags",
  "forum_title",
  "category_title",
  "product_area_title",
  "content",
];
const hubFilters =
  "NOT gs_data_source:tags AND NOT content_type:productUpdate AND NOT content_type:event";
/** The service of the content hub speaks the protocol of this client. */
const hubClient = "Algolia for JavaScript (5.59.0); Lite (5.59.0); Browser";

/** The requests of one knowledge center. */
export class CenterRequests {
  readonly id: string;
  readonly #host: CenterHost;
  readonly #isFirst: boolean;
  readonly #login: ContentLogin;
  /** `isFirst` picks the addresses of the first generation of knowledge centers. */
  constructor(
    host: CenterHost,
    id: string,
    isFirst: boolean,
    login: ContentLogin
  ) {
    this.#host = host;
    this.id = id;
    this.#isFirst = isFirst;
    this.#login = login;
  }
  get #place() {
    return `${this.#host.visitor.product}/${this.id}`;
  }
  get #api() {
    return this.#host.settings.api;
  }
  get #version() {
    return this.#isFirst ? "v2" : "v3";
  }
  #ask(
    path: string,
    parameters: Fields,
    { onAnswer, onFailure }: Answering,
    isSigned = false
  ) {
    const { signal, transport, visitor } = this.#host;
    const headers = isSigned ? this.#login.headers() : undefined;
    const work = async () => {
      const answer = await transport.read(`${this.#api}/${path}`, {
        onStatus: (status) => {
          if (headers && status === rejected) {
            this.#login.onRejected(headers.Authorization);
          }
        },
        parameters,
        ...(headers && { headers }),
      });
      if (signal.aborted) {
        return;
      }
      if (!answer) {
        onFailure?.();
        return;
      }
      const { propertyGroupId } = fieldsOf(answer.value);
      if (!isPresent(propertyGroupId) || propertyGroupId === visitor.product) {
        onAnswer(answer.value);
      }
    };
    void transport.track(work());
  }
  #track(kind: string, details: Fields, onAnswer?: () => void) {
    const { transport } = this.#host;
    transport.send(
      `${this.#api}/v1/kc/${this.#place}/track/${kind}`,
      { parameters: { ...visitFacts(this.#host), ...details } },
      onAnswer
    );
  }
  content(answering: Answering) {
    const parameters = { ai: this.#host.visitor.id };
    this.#ask(
      `${this.#version}/kc/content/${this.#place}`,
      parameters,
      answering
    );
  }
  trackToggle(isOpen: boolean, taskList?: string, state?: string) {
    this.#track("toggle", {
      kcid: this.id,
      kct: isOpen,
      ...(taskList && { tlid: taskList }),
      ...(state && { kcSt: state }),
    });
  }
  trackArticle(
    id: string,
    category: string,
    { recommendation, search }: Finding,
    taskList: string | undefined,
    onAnswer: () => void
  ) {
    const details = {
      catid: category,
      kcid: this.id,
      recId: recommendation || null,
      searchTerm: search,
      ...(taskList && { tlid: taskList }),
    };
    this.#track(`article/${id}`, details, onAnswer);
  }
  trackLink(
    id: string,
    { recommendation, search }: Finding,
    onAnswer: () => void
  ) {
    const details = {
      kcid: this.id,
      recId: recommendation || null,
      searchTerm: search,
    };
    this.#track(`webLink/${id}`, details, onAnswer);
  }
  trackExternal(
    { id, provider, title, url }: Fields,
    { recommendation, search }: Finding
  ) {
    this.#track(
      `article/external/${id}`,
      Object.fromEntries([
        ["art", title],
        ["ai", this.#host.visitor.id],
        ["arpro", provider],
        ["aru", url],
        ["ari", id],
        ["recId", recommendation],
        ["searchTerm", search],
      ])
    );
  }
  #trackPost(
    { id, title, type, url }: Fields,
    search: string,
    done: () => void
  ) {
    const details = { cct: title, ccu: url, searchTerm: search };
    this.#track(`community/${type}/${id}`, details, done);
  }
  search(
    text: string,
    labels: Value,
    email: string | undefined,
    answering: Answering
  ) {
    const { addresses, settings, visitor } = this.#host;
    const { path } = addresses.mask({
      hash: "",
      host: "",
      path: window.location.pathname.replace(/^\//u, ""),
      query: "",
      scheme: "",
    });
    const parameters = {
      ...visitFacts(this.#host),
      ...Object.fromEntries([
        ["searchTerm", text],
        ["labels", listOf(labels).join(",")],
        ["url", settings.text("overrideBotSearchContextUrl") ?? path],
        ["ai", visitor.id],
        ["userEmail", email],
      ]),
    };
    const base = this.#isFirst ? "v2/kc/docs/v2" : "v3/kc/docs";
    this.#ask(`${base}/${this.#place}`, parameters, answering, true);
  }
  get hub() {
    return this.#login.search;
  }
  /** Hear when the key of the content hub comes or goes. */
  watchHub(listener: () => void, signal: AbortSignal) {
    const stop = this.#host.hub.on("hubSearch", listener);
    signal.addEventListener("abort", stop, { once: true });
  }
  /** Search the articles, posts and courses of the content hub. */
  searchHub(query: string, page: number, { onAnswer, onFailure }: Answering) {
    const { hub } = this;
    const { settings, signal, transport } = this.#host;
    if (!hub) {
      return;
    }
    const work = async () => {
      const answer = await transport.read(
        `${settings.search}/1/indexes/*/queries`,
        {
          body: {
            requests: [
              Object.fromEntries([
                ["indexName", hub.index],
                ["query", query],
                ["page", page],
                ["hitsPerPage", hubPage],
                ["filters", hubFilters],
                ["restrictSearchableAttributes", hubFields],
                ["analyticsTags", ["px-authenticated", "px-live"]],
              ]),
            ],
          },
          headers: {
            "content-type": "text/plain",
            "x-search-host-id": hub.appId,
          },
          parameters: {
            "x-algolia-agent": hubClient,
            "x-algolia-api-key": hub.key,
            "x-algolia-application-id": hub.appId,
            "x-algolia-request-id": crypto.randomUUID().slice(0, 11),
          },
        }
      );
      if (signal.aborted) {
        return;
      }
      if (answer) {
        onAnswer(answer.value);
      } else {
        onFailure?.();
      }
    };
    void transport.track(work());
  }
  /** Read the text of an article in the knowledge base. */
  article(
    id: string,
    propertyGroupId: Value,
    title: string,
    answering: Answering
  ) {
    const parameters = {
      ...visitFacts(this.#host),
      ...Object.fromEntries([
        ["propertyGroupId", propertyGroupId],
        ["articleId", id],
        ["ai", this.#host.visitor.id],
        ["art", title],
      ]),
    };
    this.#ask(`${this.#version}/kc/doc/${this.#place}`, parameters, answering);
  }
  /** Read an article that the content does not list. */
  articleById(id: string, answering: Answering) {
    const { id: person, product } = this.#host.visitor;
    this.#ask(
      `v2/kc/content/article/${product}/${id}`,
      { ai: person },
      answering
    );
  }
  posts(
    text: string,
    sortBy: string,
    userEmail: string | undefined,
    answering: Answering
  ) {
    if (this.#isFirst && !text) {
      this.#ask(
        `v2/kc/docs/community/content/${this.#place}`,
        { sortBy, userEmail },
        answering,
        true
      );
      return;
    }
    const parameters = {
      ...visitFacts(this.#host),
      searchTerm: text,
      sortBy,
      userEmail,
    };
    const base = this.#isFirst
      ? "v2/kc/docs/community"
      : "v3/kc/community/docs/content";
    this.#ask(`${base}/${this.#place}`, parameters, answering, true);
  }
  #postFacts(contentId: string, contentType: string, userEmail?: string) {
    return { ...visitFacts(this.#host), contentId, contentType, userEmail };
  }
  get #posts() {
    return this.#isFirst ? "v2/kc/doc/community" : "v3/kc/community/doc";
  }
  post(
    item: Fields,
    search: string,
    userEmail: string | undefined,
    onTracked: () => void,
    answering: Answering
  ) {
    if (search) {
      this.#trackPost(item, search, onTracked);
    }
    this.#ask(
      `${this.#posts}/${this.#place}`,
      this.#postFacts(String(item.id), String(item.type), userEmail),
      answering,
      true
    );
  }
  vote(
    { id, isLiked, type }: Post,
    userEmail: string | undefined,
    answering: Answering
  ) {
    const verb = type === "idea" ? "vote" : "like";
    this.#ask(
      `${this.#posts}/${isLiked ? "un" : ""}${verb}/${this.#place}`,
      this.#postFacts(id, type, userEmail),
      answering,
      true
    );
  }
}
