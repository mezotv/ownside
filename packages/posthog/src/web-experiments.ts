import { accountMarkup } from "@ownside/widget/markup";

import type { FeatureFlags } from "./flags.js";
import type { Feature, Host } from "./host.js";
import { isBot } from "./page-properties.js";
import { matchesOperator } from "./property-match.js";
import { queryValue } from "./urls.js";
import {
  isMissing,
  isNumber,
  isRecord,
  isText,
  leadingNumber,
  listOf,
  recordOf,
  textOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

interface Transform {
  selector: string;
  html?: string | undefined;
  css?: string | undefined;
}
interface Variant {
  conditions: Properties | undefined;
  transforms: Transform[];
}
interface Experiment {
  flag: string | undefined;
  id: number | undefined;
  name: string;
  variants: Map<string, Variant>;
}

const readTransform = (value: Value): Transform[] => {
  const { css, html, selector } = recordOf(value);
  return isText(selector) && selector
    ? [{ css: textOf(css), html: textOf(html), selector }]
    : [];
};
const readVariant = (value: Value): Variant => {
  const { conditions, transforms } = recordOf(value);
  return {
    conditions: isRecord(conditions) ? conditions : undefined,
    transforms: listOf(transforms).flatMap(readTransform),
  };
};
const readExperiment = (value: Value): Experiment => {
  const { feature_flag_key: flag, id, name, variants } = recordOf(value);
  return {
    flag: textOf(flag) || undefined,
    id: isNumber(id) ? id : undefined,
    name: textOf(name) ?? "",
    variants: new Map(
      Object.entries(recordOf(variants)).map(([key, item]) => [
        key,
        readVariant(item),
      ])
    ),
  };
};

const matchesUrl = ({ conditions }: Variant, url: string) => {
  const wanted = conditions?.url;
  return (
    !wanted ||
    matchesOperator(textOf(conditions.urlMatchType) ?? "icontains", wanted, url)
  );
};
/** Campaign conditions apply only to visits that name a source. */
const matchesCampaign = ({ conditions }: Variant) => {
  if (isMissing(conditions?.utm)) {
    return true;
  }
  const wanted = recordOf(conditions.utm);
  const { href } = location;
  return (
    queryValue(href, "utm_source") !== "" &&
    ["utm_campaign", "utm_source", "utm_medium", "utm_term"].every(
      (name) => !wanted[name] || wanted[name] === queryValue(href, name)
    )
  );
};

/** Keep new tabs apart from this page, and drop every other target. */
const limitLinks = (root: DocumentFragment) => {
  for (const link of root.querySelectorAll("a[target]")) {
    if (link.getAttribute("target")?.toLowerCase() === "_blank") {
      const kept = (link.getAttribute("rel") ?? "")
        .split(/\s+/u)
        .filter((word) => word && !/^(?:opener|noopener)$/iu.test(word));
      link.setAttribute("rel", [...kept, "noopener"].join(" "));
    } else {
      link.removeAttribute("target");
    }
  }
  return root;
};
const transform = ({ css, html, selector }: Transform) => {
  let elements: Iterable<Element> = [];
  try {
    elements = document.querySelectorAll(selector);
  } catch {
    // The account stored a selector that this browser cannot read.
  }
  for (const element of elements) {
    if (element.localName === "script") {
      continue;
    }
    if (html) {
      element.replaceChildren(limitLinks(accountMarkup(html)));
    }
    if (css) {
      element.setAttribute("style", css);
    }
  }
};

/** Apply the page changes of no-code experiments. */
export class WebExperiments implements Feature {
  readonly #host: Host;
  readonly #flags: FeatureFlags;
  #known: Map<string, Experiment> | undefined;
  #stop: (() => void) | undefined;

  constructor(host: Host, flags: FeatureFlags) {
    this.#host = host;
    this.#flags = flags;
  }
  get #allowed() {
    return !(
      !this.#host.capturing ||
      isBot(this.#host.config.custom_blocked_useragents)
    );
  }
  get #url() {
    const { get_current_url: read } = this.#host.config;
    return read?.(location.href) ?? location.href;
  }

  start() {
    this.#stop = this.#flags.onFeatureFlags((flags) => {
      if (!this.#allowed || this.#host.config.disable_web_experiments) {
        return;
      }
      if (!this.#known) {
        this.#known = new Map();
        this.#load((experiments) => this.#evaluate(experiments));
        this.#preview();
        return;
      }
      for (const flag of flags) {
        const experiment = this.#known.get(flag);
        if (experiment) {
          this.#applyFlag(experiment, flag);
        }
      }
    });
  }
  /** Ask again after a visitor who refused changes their mind. */
  discard() {
    this.#known = undefined;
  }
  dispose() {
    this.#stop?.();
    this.#stop = undefined;
    this.#known = undefined;
  }

  #load(use: (experiments: Experiment[]) => void) {
    const { config, router } = this.#host;
    this.#host.send({
      callback: ({ json, statusCode }) => {
        const { experiments } = recordOf(statusCode === 200 ? json : undefined);
        use(listOf(experiments).map(readExperiment));
      },
      method: "GET",
      stamp: "query",
      url: router.url("api", `/api/web_experiments/?token=${config.token}`),
    });
  }
  #evaluate(experiments: readonly Experiment[]) {
    const known = new Map<string, Experiment>();
    this.#known = known;
    for (const experiment of experiments) {
      if (experiment.flag) {
        known.set(experiment.flag, experiment);
        this.#applyFlag(experiment, experiment.flag);
        continue;
      }
      for (const [name, variant] of experiment.variants) {
        if (variant.conditions && matchesCampaign(variant)) {
          this.#apply(experiment, name);
        }
      }
    }
  }
  #applyFlag(experiment: Experiment, flag: string) {
    const value = this.#flags.getFeatureFlag(flag);
    if (isText(value)) {
      this.#apply(experiment, value);
    }
  }
  #apply(experiment: Experiment, name: string, always = false) {
    const variant = experiment.variants.get(name);
    if (
      !variant ||
      name === "control" ||
      !(always || matchesUrl(variant, this.#url))
    ) {
      return;
    }
    this.#host.log.info(`Applying ${name} of "${experiment.name}"`);
    for (const change of variant.transforms) {
      transform(change);
    }
  }
  /** Show one variant to a person who follows a preview link. */
  #preview() {
    const id = leadingNumber(queryValue(location.href, "__experiment_id"));
    const name = queryValue(location.href, "__experiment_variant");
    if (id && name) {
      this.#load((experiments) => {
        const experiment = experiments.find((item) => item.id === id);
        if (experiment) {
          this.#apply(experiment, name, true);
        }
      });
    }
  }
}
