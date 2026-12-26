import { isText, parseFields, parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { pickEvenly, pickSeveral, pickWeighted } from "./choose.js";
import { escapeText, unescapeText } from "./escapes.js";
import { pairHash, random, share, wordHash } from "./hashes.js";
import type { Runtime } from "./runtime.js";
import type { Experiment, Identifier, SmartObject } from "./site.js";
import { queryValue } from "./urls.js";
import {
  attribution,
  attributionMethod,
  canKeep,
  canKeepAttribution,
  canReuse,
  completeVersion,
  isAttributedOnChoice,
  isControl,
  manualVersion,
  mechanisms,
  newVersion,
  selectionMethod,
  versionParts,
} from "./versions.js";

/** A variation as experiments store it: its id and name in escaped form. */
interface Option {
  id: string;
  name?: string | undefined;
  weight?: number | null | undefined;
}
export interface Choice {
  id: Value;
  name: string;
}
export interface Stored {
  method: string;
  /** Session number and time of the choice. */
  selection: string;
  variations: string;
  version: string;
}
type Stage = "c" | "cust" | "get" | "ri";
export type ReportRow = (string | number | null)[];
const stages = new Map<string, Stage>([
  [attribution.afterClick, "c"],
  [attribution.afterView, "ri"],
  [attribution.explicit, "cust"],
  [attribution.implicit, "get"],
]);
const isAllowed = ({ traffic = 100 }: Experiment) =>
  Math.floor(1000 * random()) < traffic * 10;
const forced = (id: string) => queryValue(`__dyfc_${id}`)?.split(",");

const outside = "-1";
/** Whether a stored variation means that the visitor takes no part. */
export const isSkippedVariation = (id: string) => id === outside;
const internalNames = [
  "Smart_Object_For_Placement",
  "Smart_Action_For_Placement",
  "_dy_collection_inject",
];
const toChoice = (text: string): Choice => {
  const [id = "", name] = text.split(":");
  const plain = unescapeText(id);
  return {
    id: parseValue(plain) ?? plain,
    name: name === undefined ? "" : unescapeText(name),
  };
};
const optionText = ({ id, name }: Option) =>
  name === undefined ? id : `${id}:${name}`;
const setIdOf = (options: Option[]) =>
  String(
    wordHash(
      options
        .map(({ id }) => `${id}:`)
        .toSorted((left, right) => (left < right ? -1 : 1))
        .join("")
    )
  );

export const createExperiments = (runtime: Runtime) => {
  const { data, hub, session, storage } = runtime;
  const known = data.oexps ?? {};
  const chosen = new Map<string, Stored>();
  const impressed = new Set<string>();
  const page = String(Math.floor(1 + 99_999 * random()));
  const load = { page, session: session.number };
  const objects = new Map<string, { campaign: string; object: SmartObject }>();
  const internal = new Set<string>();
  for (const [campaign, { name, rules }] of Object.entries(data.otags ?? {})) {
    for (const { smartObject } of rules) {
      objects.set(String(smartObject.experiment), {
        campaign,
        object: smartObject,
      });
    }
    if (internalNames.some((start) => name.startsWith(start)) && rules[0]) {
      internal.add(String(rules[0].smartObject.experiment));
    }
  }

  const idOf = (name: Identifier) => {
    if (known[name]) {
      return String(name);
    }
    return Object.entries(known).find(
      ([, experiment]) =>
        experiment.name.toLowerCase() === String(name).toLowerCase()
    )?.[0];
  };
  const variationIdOf = (id: string, name: Identifier) =>
    known[id]?.variations.find((variation) =>
      isText(name)
        ? variation.name.toLowerCase() === name.toLowerCase()
        : variation.id === name
    )?.id;

  const save = () =>
    storage.write(
      "_dyexps",
      [...chosen]
        .toSorted(([left], [right]) => Number(left) - Number(right))
        .map(([id, { method, selection, variations, version }]) =>
          [id, version, variations, method, selection].join("|")
        )
        .join("##")
    );
  const selectionNow = () => `${load.session}:${Date.now()}`;
  const readAttributions = () =>
    (storage.read("_dy_att_exps") ?? "").split("##").filter(Boolean);
  /** Keep the stored choices of experiments that still run in the same version. */
  const refresh = () => {
    chosen.clear();
    const stored = storage.read("_dyexps");
    for (const text of (stored ?? "").split("##")) {
      const [id = "", version = "", variations = "", method = "", selection] =
        text.split("|");
      const experiment = known[id];
      if (experiment && canKeep(experiment, version, selection, load.session)) {
        chosen.set(id, {
          method,
          selection: selection ?? selectionNow(),
          variations,
          version,
        });
      }
    }
    if (stored) {
      save();
    }
    const attributions = readAttributions();
    if (attributions.length) {
      const kept = attributions.filter((text) => {
        const fields = text.split("|");
        const [id = "", version = ""] = fields;
        const selection = fields.at(4);
        const experiment = known[id];
        return (
          experiment !== undefined &&
          canKeep(experiment, version, selection, load.session) &&
          canKeepAttribution(experiment, version, selection, load.session)
        );
      });
      storage.write("_dy_att_exps", kept.join("##"));
    }
  };

  /** Credit variations with later goals once their stage is reached. */
  const attribute = (
    stage: Stage,
    id: string,
    version: string,
    variations: Value[],
    method = attributionMethod(known[id])
  ) => {
    if (!version || stages.get(method) !== stage) {
      return;
    }
    const entries = readAttributions();
    const index = entries.findIndex((text) => text.startsWith(`${id}|`));
    const [, storedVersion, storedIds = ""] = entries[index]?.split("|") ?? [];
    const ids =
      method === attribution.afterView && storedVersion === version
        ? [...new Set([...storedIds.split(","), ...variations.map(String)])]
        : variations;
    entries.splice(
      index === -1 ? entries.length : index,
      1,
      [id, version, ids.join(","), "2", selectionNow()].join("|")
    );
    storage.write("_dy_att_exps", entries.join("##"));
  };

  const versionOf = (id: string) => chosen.get(id)?.version ?? null;
  const store = (id: string, version: string, variations: string[]) => {
    const experiment = known[id];
    if (!experiment) {
      return;
    }
    chosen.set(id, {
      method: selectionMethod(experiment),
      selection: selectionNow(),
      variations: variations.join(","),
      version: completeVersion(experiment, version, load),
    });
    save();
    if (isAttributedOnChoice(experiment)) {
      attribute(
        "get",
        id,
        versionOf(id) ?? "",
        variations.map((text) => toChoice(text).id)
      );
    }
  };

  const reuse = (id: string, experiment: Experiment, version: string) => {
    const entry = chosen.get(id);
    if (
      !entry ||
      !canReuse(experiment, entry.version, version, entry.selection)
    ) {
      return;
    }
    const choices = entry.variations
      .split(",")
      .filter(Boolean)
      .map((text) => toChoice(text));
    entry.selection = selectionNow();
    save();
    if (isAttributedOnChoice(experiment)) {
      attribute(
        "get",
        id,
        entry.version,
        choices.map((choice) => choice.id)
      );
    }
    return choices;
  };
  const isPreset = (id: string, experiment: Experiment) =>
    versionOf(id)?.split(":")[versionParts.group] === mechanisms.control &&
    String(experiment.controlGroup?.method) === "0";

  /** Draws that stay the same for a visitor or a session. */
  const drawsFor = (experiment: Experiment) => {
    const visitor = runtime.visitor();
    const scope = String(experiment.stickiness);
    if (!visitor) {
      return { control: random, factor: 0, variation: random };
    }
    const seed =
      scope === "1"
        ? `${visitor}${experiment.reweightId ?? 0}${load.session}`
        : visitor;
    const factor = share(`${seed}${experiment.version}`);
    const control = share(
      `${seed}${experiment.reportVersion}static control group string`
    );
    const sticky = scope === "0" || scope === "1";
    return {
      control: () => control,
      factor: sticky ? factor : 0,
      variation: sticky ? () => factor : random,
    };
  };
  const predict = (id: string, version: number, options: Option[]) => {
    const text = storage.read("_dyprdobj");
    const entry = text ? parseFields(text)?.[`${id}|${version}`] : undefined;
    const found = isText(entry) ? parseFields(entry) : undefined;
    const ids = found?.varIdArr;
    if (!isText(ids) || !ids) {
      return;
    }
    const methods = found?.smechArr;
    return {
      methods: isText(methods) && methods ? methods.split(",") : ["0"],
      options: ids
        .split(",")
        .flatMap((item) => options.filter((option) => option.id === item)),
      size: ids.split(",").length,
    };
  };
  const compute = (
    id: string,
    experiment: Experiment,
    version: string,
    options: Option[],
    count: number,
    canPredict: boolean
  ) => {
    const draws = drawsFor(experiment);
    const controlShare = draws.control();
    const parts = version.split(":");
    parts[versionParts.share] = String(draws.factor);
    parts[versionParts.controlShare] = String(controlShare);
    const inControl = isControl(
      experiment,
      versionOf(id),
      parts.join(":"),
      draws.control
    );
    const found = canPredict
      ? predict(id, experiment.version, options)
      : undefined;
    const prediction = found && found.size >= count ? found : undefined;
    const result = (() => {
      const given = forced(id);
      if (count > options.length || count <= 0) {
        return { mechanism: mechanisms.manual, options: [] };
      }
      if (given) {
        return {
          mechanism: mechanisms.manual,
          options: given.flatMap((item) =>
            options.filter((option) => option.id === item)
          ),
        };
      }
      const { method, varIds } = experiment.controlGroup ?? {};
      if (inControl) {
        const random_ = String(method) === "1";
        const preset = String(method) === "0" && varIds !== undefined;
        const picked = random_
          ? pickEvenly(options, count, draws.variation)
          : String(varIds)
              .split(",")
              .slice(0, count)
              .map((text): Option => {
                const [presetId = "", name] = text.split(":");
                return { id: presetId, name };
              });
        return random_ || preset
          ? {
              mechanism: mechanisms.control,
              methods: [prediction ? "1" : "2"],
              options: picked,
            }
          : { mechanism: mechanisms.manual, options: [] };
      }
      if (prediction) {
        return {
          mechanism: mechanisms.predicted,
          methods: prediction.methods,
          options: prediction.options.slice(0, count),
        };
      }
      if (options[0]?.weight === undefined || options[0].weight === null) {
        return {
          mechanism: mechanisms.manual,
          options: pickEvenly(options, count, draws.variation),
        };
      }
      const single =
        count === 1 ? pickWeighted(options, draws.variation) : undefined;
      const several =
        count === 1 ? [] : pickSeveral(options, count, draws.variation);
      return {
        mechanism: String(experiment.weightMechanism ?? mechanisms.weights),
        methods: [String(experiment.weightSubMechanism ?? "0")],
        options: single ? [single] : several,
      };
    })();
    parts[versionParts.group] = result.mechanism;
    parts[versionParts.method] = (result.methods ?? ["0"]).join(".");
    const texts = result.options.slice(0, count).map(optionText);
    store(id, parts.join(":"), texts);
    return texts.map((text) => toChoice(text));
  };

  const attributionProps = (id?: string) => ({
    loadSeq: Number(load.page),
    method: id ? attributionMethod(known[id]) : attribution.implicit,
    sesLoadSeq: Number(load.session),
  });
  const announce = (id: string, choices: Choice[]) => {
    const detail = {
      attributionProps: {
        method: attribution.implicit,
        sesLoadSeq: String(load.session),
      },
      experiment: Number(id),
      variationIds: choices.map((choice) => choice.id),
      versionDataStr: versionOf(id),
    };
    hub.publish("dy-after-render", "Experiment Decision", detail);
    hub.publish("dy-decision-made", "Experiment Decision", detail);
  };
  const decide = (
    id: string,
    count: number,
    options: Option[],
    { canPredict = true, force = false, set = "" } = {}
  ): Choice[] => {
    const experiment = known[id];
    if (!experiment) {
      return [];
    }
    const version = newVersion(experiment, load, { set });
    if (!force && !forced(id)) {
      const kept = reuse(id, experiment, version);
      if (kept && (kept.length === count || isPreset(id, experiment))) {
        return kept;
      }
    }
    let choices: Choice[] = [];
    if (isAllowed(experiment)) {
      choices = compute(id, experiment, version, options, count, canPredict);
    } else {
      store(id, version, [outside]);
    }
    announce(id, choices);
    return choices;
  };

  /** What identifies a visit to an experiment in reports. */
  const visitOf = (id: string, version: string | null) => {
    const parts = version?.split(":") ?? [];
    if (objects.get(id)?.object.experimentMode === "affinity") {
      return {
        decision: parts[versionParts.controlShare] ?? null,
        visit: parts[versionParts.decision] ?? null,
      };
    }
    const visitor = runtime.visitor();
    const factor = parts[versionParts.share];
    const legacy = parts[versionParts.session] ?? "";
    const number = Number(legacy);
    let value = String(version);
    if (factor && factor !== "0") {
      value = factor;
    } else if (
      !factor &&
      parts.length > 5 &&
      !(legacy && number >= 0 && number <= 100_000)
    ) {
      value = parts.with(5, "").join(":");
    }
    return {
      decision: pairHash(visitor, String(parts[versionParts.controlShare])),
      visit:
        Number(id) < 9000
          ? wordHash(`${visitor}|${value}`)
          : pairHash(visitor, value),
    };
  };
  const rowOf = (id: string, version: string, text: string): ReportRow => {
    const parts = version.split(":");
    const [variation = "", name] = text.split(":");
    const [main = "", set = ""] = parts;
    const { decision, visit } = visitOf(id, version);
    const dated = parts.length >= 7;
    const method = parts[versionParts.method];
    return [
      id,
      main,
      variation,
      set ? 1 : 0,
      set || null,
      set && name !== undefined ? decodeURIComponent(name) : null,
      visit,
      dated ? (parts[versionParts.group] ?? null) : null,
      method && method !== "0" ? method : null,
      decision,
    ];
  };
  const rowsOf = (id: string, version: string, variations: string) =>
    variations
      .split(",")
      .filter((text) => text.split(":")[0] !== outside)
      .map((text) => rowOf(id, version, text));

  return {
    announce,
    attribute,
    attributionProps,
    campaignOf: (id: string) => objects.get(id)?.campaign,
    /** Choose variations out of the ones the account configured. */
    choose(name: Identifier, count = 1, options: { force?: boolean } = {}) {
      const id = idOf(name);
      const experiment = id === undefined ? undefined : known[id];
      return id === undefined || !experiment
        ? null
        : decide(
            id,
            count,
            experiment.variations.map((item) => ({
              id: String(item.id),
              name: item.name,
              weight: item.weight,
            })),
            options
          );
    },
    /** Choose out of variations that the page supplies. */
    chooseDynamic(
      name: Identifier,
      variations: { id: Value; name?: string; weight?: number }[],
      count = 1,
      { force = false, setId }: { force?: boolean; setId?: string } = {}
    ) {
      const id = idOf(name);
      const experiment = id === undefined ? undefined : known[id];
      if (id === undefined || !experiment) {
        return null;
      }
      const given = variations.map((item): Option => ({
        id: escapeText(JSON.stringify(item.id)),
        name: item.name === undefined ? undefined : escapeText(item.name),
        weight: item.weight,
      }));
      const set = setId ?? setIdOf(given);
      const synced = String(experiment.versionHash) === set;
      const options =
        synced &&
        experiment.variations.length &&
        experiment.variations.length === given.length
          ? experiment.variations.map((item) => ({
              id: String(item.id),
              name: escapeText(item.name),
              weight: item.weight,
            }))
          : given;
      return decide(id, count, options, { canPredict: synced, force, set });
    },
    find: (name: Identifier) => {
      const id = idOf(name);
      return id === undefined ? undefined : known[id];
    },
    idOf,
    isInternal: (id: string) => internal.has(id),
    /** The stored choice, when a new visit may reuse it. */
    kept(name: Identifier) {
      const id = idOf(name);
      const experiment = id === undefined ? undefined : known[id];
      return id !== undefined && experiment
        ? reuse(id, experiment, newVersion(experiment, load))
        : undefined;
    },
    /** Whether an experiment or variation is reported for the first time since the page loaded. */
    markReported(kind: "experiment" | "variation", id: Value) {
      const key = `${kind}|${String(id)}`;
      const fresh = !impressed.has(key);
      impressed.add(key);
      return fresh;
    },
    newPage() {
      load.page = String(Math.floor(1 + 99_999 * random()));
      load.session = session.number;
    },
    objectOf: (id: string) => objects.get(id)?.object,
    get pageNumber() {
      return load.page;
    },
    refresh,
    rowOf,
    /** Every choice that counts towards goals, as reports send it. */
    rows(): ReportRow[] {
      const rows = [...chosen]
        .filter(([, { method }]) => method !== "1")
        .toSorted(([left], [right]) => Number(left) - Number(right))
        .flatMap(([id, { variations, version }]) =>
          rowsOf(id, version, variations)
        );
      const credited = readAttributions().flatMap((text) => {
        const [id = "", version = "", variations = "", method] =
          text.split("|");
        return method === "2" && chosen.get(id)?.method !== "0"
          ? rowsOf(id, version, variations)
          : [];
      });
      return [...rows, ...credited];
    },
    set(name: Identifier, variation: Identifier) {
      const id = idOf(name);
      const experiment = id === undefined ? undefined : known[id];
      if (id === undefined || !experiment) {
        return false;
      }
      const variationId = variationIdOf(id, variation) ?? variation;
      store(id, manualVersion(experiment, load), [String(variationId)]);
      return true;
    },
    /** Store an affinity decision that the server made. */
    setAffinity(
      id: string,
      variations: string[],
      {
        decision,
        group,
        method,
        mechanism,
        version: served,
      }: {
        decision: string;
        group: string;
        mechanism: string;
        method: string;
        version: string;
      }
    ) {
      if (known[id]) {
        const version = [
          served,
          "",
          "__dontcareweight",
          Date.now(),
          load.page,
          load.session,
          mechanism,
          method,
          decision,
          group,
        ].join(":");
        store(id, version, variations);
      }
    },
    setStored(id: string, version: string, variations: string[]) {
      store(id, version, variations);
    },
    stored: (id: string) => chosen.get(id),
    variationIdOf,
    versionOf,
    visitOf,
  };
};
export type Experiments = ReturnType<typeof createExperiments>;
