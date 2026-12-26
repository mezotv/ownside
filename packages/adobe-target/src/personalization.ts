import { fieldsOf, isFields, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { createActionRunner, createHiding } from "./actions.js";
import { createCollect } from "./collect.js";
import { groupBy, isEmpty } from "./data.js";
import type {
  Decision,
  EventDraft,
  Extension,
  PersonalizationOptions,
} from "./extension.js";
import { createInteractions, decisionsOf } from "./interactions.js";
import { createMessages } from "./messages.js";
import { accepted } from "./options.js";
import type { Option, Options } from "./options.js";
import { createProposition, pageScope, schemas } from "./propositions.js";
import type { Proposition } from "./propositions.js";
import { createRenderer } from "./render.js";
import type { Runtime } from "./runtime.js";
import { exactRecord, list, openRecord, required, text } from "./schema.js";
import { normalizeSurfaces, pageSurface } from "./surfaces.js";
import { createViews } from "./views.js";

/** Content to show that the page received in an earlier response. */
export interface ApplyPropositionsOptions {
  /** Where to show HTML and which element collects clicks, by scope. */
  metadata?: Record<string, { actionType?: string; selector?: string }>;
  propositions?: Fields[];
  /** Also show the stored offers of this view. */
  viewName?: string;
}

const requestedSchemas = [
  schemas.defaultContent,
  schemas.html,
  schemas.json,
  schemas.redirect,
  schemas.ruleset,
  schemas.inApp,
  schemas.contentCard,
];
const applicable = new Set([
  schemas.defaultContent,
  schemas.domAction,
  schemas.html,
  schemas.inApp,
]);

const applyRule = required(
  exactRecord({
    metadata: openRecord({}),
    propositions: required(
      list(
        required(
          openRecord({
            id: required(text),
            items: required(
              list(
                openRecord({
                  data: openRecord({}),
                  id: required(text),
                  schema: required(text),
                }),
                { filled: true }
              )
            ),
            scope: required(text),
            scopeDetails: required(
              openRecord({ decisionProvider: required(text) })
            ),
          })
        ),
        { filled: true }
      )
    ),
    viewName: text,
  })
);

/** Add the place for HTML offers, which their own data leaves open. */
const placeItems = (items: Fields[], metadata: Fields) => {
  const { actionType, selector } = metadata;
  const counts = actionType === "collectInteractions";
  return items.flatMap((item) => {
    const collected = item["schema"] === schemas.json && counts;
    if (!collected && !applicable.has(String(item["schema"]))) {
      return [];
    }
    if (!collected && item["schema"] !== schemas.html) {
      return [{ ...item }];
    }
    if (isEmpty(metadata)) {
      return [];
    }
    return [
      {
        ...item,
        data: { ...fieldsOf(item["data"]), selector, type: actionType },
        schema: collected ? schemas.domAction : item["schema"],
      },
    ];
  });
};
const placed = ({
  metadata = {},
  propositions = [],
}: ApplyPropositionsOptions) =>
  propositions
    .filter(
      ({ renderAttempted, scope }) => !(scope === pageScope && renderAttempted)
    )
    .map(({ id, items, scope, scopeDetails }) => ({
      id,
      items: placeItems(
        listOf(items).filter(isFields),
        fieldsOf(metadata[String(scope)])
      ),
      scope,
      scopeDetails,
    }))
    .filter(({ items }) => items.length > 0);

/** Collect results in order, so that a later event can report all of them. */
const createShown = () => {
  let latest: Promise<Fields[]> = Promise.resolve([]);
  return {
    add(work: Promise<Fields[]>) {
      const previous = latest;
      latest = (async () => {
        const known = await previous;
        try {
          return [...known, ...(await work)];
        } catch {
          return known;
        }
      })();
    },
    take() {
      const taken = latest;
      latest = Promise.resolve([]);
      return taken;
    },
  };
};

const isAuthoring = () => location.href.includes("adobe_authoring_enabled");
const unique = (values: string[]) => [...new Set(values)];

/** Request, show and measure personalized content. */
export const personalizationExtension = (runtime: Runtime): Extension => {
  const { config, consent, logger } = runtime;
  const hiding = createHiding(runtime);
  const interactions = createInteractions(config);
  const views = createViews();
  const shown = createShown();
  const collect = createCollect(runtime);
  const renderer = createRenderer(runtime, {
    collect,
    hiding,
    interactions,
    runAction: createActionRunner(runtime, hiding),
    showMessage: createMessages(runtime),
  });
  const background = (work: () => Promise<void>) =>
    runtime.background("personalization rendering", work);
  const started = (message: string, scope: string, parts: Proposition[]) => {
    if (parts.length > 0) {
      const propositions = parts.map(({ payload }) => payload);
      logger.report("onContentRendering", {
        data: { payload: { propositions, scope }, status: "rendering-started" },
        message,
      });
    }
  };
  /** Report what was shown, now or with a later event. */
  const showAndNotify = (
    render: () => Promise<Fields[]>,
    sendDisplayEvent: boolean,
    notify: (rendered: Fields[]) => Promise<void>
  ) => {
    const work = render();
    if (sendDisplayEvent) {
      background(async () => notify(await work));
    } else {
      shown.add(work);
      background(async () => {
        await work;
      });
    }
  };
  const displayed =
    (viewName: string | undefined) => async (items: Fields[]) => {
      if (items.length > 0) {
        await collect({ propositions: items, viewName });
      }
    };

  const queryOf = (
    scopes: string[],
    options: PersonalizationOptions,
    byDefault: boolean
  ) => {
    const surfaces = normalizeSurfaces(options.surfaces ?? [], logger);
    const decisionScopes = [...scopes, ...(options.decisionScopes ?? [])];
    if (byDefault) {
      decisionScopes.push(pageScope);
      surfaces.push(pageSurface());
    }
    return {
      decisionScopes: unique(decisionScopes),
      schemas: decisionScopes.includes(pageScope)
        ? [...requestedSchemas, schemas.domAction]
        : requestedSchemas,
      surfaces: unique(surfaces),
    };
  };
  const fetchOffers = (draft: EventDraft, query: Fields) => {
    const { event, onFailure, onResponse, personalization = {} } = draft;
    const rendering = draft.renderDecisions ?? false;
    const { viewName } = event;
    const update = views.refresh(viewName);
    onFailure(update.cancel);
    if (!consent.declined) {
      if (rendering) {
        hiding.hideContainers(config.prehidingStyle);
      } else {
        hiding.showContainers();
      }
    }
    event.mergeQuery({ personalization: query });
    onResponse((response) => {
      const payloads = response.payloads("personalization:decisions");
      if (payloads.length === 0) {
        logger.report("onContentRendering", {
          data: { payload: { query }, status: "no-offers" },
          message: "No offers were returned.",
        });
      }
      const groups = groupBy(
        payloads.map((payload) => createProposition(payload)),
        ({ scopeType }) => scopeType
      );
      const forPage = groups.get("page") ?? [];
      const others = groups.get("proposition") ?? [];
      const forView = update.update(groups.get("view") ?? []);
      if (!rendering) {
        const { decisions, propositions } = renderer(
          [],
          [...forPage, ...forView, ...others]
        );
        return { decisions, propositions };
      }
      const { decisions, propositions, render } = renderer(
        [...forPage, ...forView],
        others
      );
      started(
        "Started rendering propositions for page-wide scope.",
        pageScope,
        forPage
      );
      started(
        `Rendering propositions started for view scope - ${viewName}.`,
        viewName ?? "",
        forView
      );
      showAndNotify(
        render,
        personalization.sendDisplayEvent ?? false,
        displayed(viewName)
      );
      hiding.showContainers();
      return { decisions, propositions };
    });
  };
  /** Show a view with stored offers, and report it with the same event. */
  const changeView = async (
    { onResponse, renderDecisions }: EventDraft,
    viewName: string
  ) => {
    const result: Options = {};
    onResponse(() => result);
    const propositions = await views.get(viewName);
    const { render, ...rest } = renderDecisions
      ? renderer(propositions)
      : renderer([], propositions);
    Object.assign(result, rest);
    if (!renderDecisions) {
      return [];
    }
    started(
      `Started rendering propositions for view scope - ${viewName}.`,
      viewName,
      propositions
    );
    return await render();
  };
  const beforeEvent = async (draft: EventDraft) => {
    const { event, onFailure, onResponse } = draft;
    const { decisionScopes = [], personalization = {} } = draft;
    onResponse(() => ({ propositions: [] }));
    onFailure(hiding.showContainers);
    if (isAuthoring()) {
      logger.warn("Rendering is disabled for authoring mode.");
      event.mergeQuery({ personalization: { enabled: false } });
      return;
    }
    const pending: Promise<Fields[]>[] = [];
    const byDefault =
      personalization.defaultPersonalizationEnabled ||
      (!views.started &&
        personalization.defaultPersonalizationEnabled !== false);
    const asked = [
      decisionScopes,
      personalization.decisionScopes ?? [],
      personalization.surfaces ?? [],
    ].some((items) => items.length > 0);
    const { viewName } = event;
    if (personalization.includeRenderedPropositions) {
      pending.push(shown.take());
    }
    if (byDefault || asked) {
      fetchOffers(draft, queryOf(decisionScopes, personalization, byDefault));
    } else if (viewName) {
      pending.push(changeView(draft, viewName));
    }
    const reported = await Promise.all(pending);
    const propositions = reported.flat();
    if (propositions.length > 0) {
      event.mergeXdm(decisionsOf(propositions, ["display"]));
    }
  };

  const apply = async (options: ApplyPropositionsOptions) => {
    const work = Promise.withResolvers<Fields[]>();
    shown.add(work.promise);
    const given = placed(options).map((payload) => createProposition(payload));
    const stored = options.viewName ? await views.get(options.viewName) : [];
    const { propositions, render } = renderer([...given, ...stored]);
    background(async () => work.resolve(await render()));
    return { propositions };
  };
  const decide = ({
    event,
    personalization = {},
    propositions,
    renderDecisions,
  }: Decision) => {
    if (!renderDecisions) {
      return;
    }
    let messages = 0;
    const parts = propositions.map((payload) => {
      const isMessage = listOf(payload["items"]).some(
        (item) => fieldsOf(item)["schema"] === schemas.inApp
      );
      messages += isMessage ? 1 : 0;
      return createProposition(payload, {
        suppressed: isMessage && messages > 1,
      });
    });
    const suppressed = new Set(
      parts.filter((part) => part.suppressed).map(({ id }) => id)
    );
    const { render } = renderer(parts);
    const viewName = event?.viewName;
    const isHidden = ({ id }: Fields) => suppressed.has(String(id));
    showAndNotify(
      render,
      personalization.sendDisplayEvent ?? true,
      async (items) => {
        const hidden = items.filter(isHidden);
        await Promise.all([
          displayed(viewName)(items.filter((item) => !isHidden(item))),
          hidden.length > 0 &&
            collect({
              action: { reason: "Conflict" },
              propositions: hidden,
              type: "suppressDisplay",
              viewName,
            }),
        ]);
      }
    );
  };
  return {
    commands: {
      applyPropositions: {
        rule(value: Option, path) {
          try {
            return applyRule(value, path);
          } catch (error) {
            logger.warn(
              "Invalid options for applyPropositions. No propositions will be applied.",
              String(error)
            );
            return { propositions: [] };
          }
        },
        run: (options) => apply(accepted<ApplyPropositionsOptions>(options)),
      },
    },
    hooks: {
      click: interactions.click,
      decision: decide,
      event: beforeEvent,
      request({ request }) {
        if (config.targetMigrationEnabled) {
          request.merge("meta.target", { migration: true });
        }
      },
      start() {
        if (consent.declined) {
          hiding.showContainers();
          return;
        }
        const waiting = async () => {
          try {
            await consent.granted();
          } catch {
            hiding.showContainers();
          }
        };
        runtime.background("consent check", waiting, { endless: true });
      },
    },
    name: "Personalization",
  };
};
