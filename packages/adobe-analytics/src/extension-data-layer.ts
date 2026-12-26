import { parseValue } from "@ownside/core/values";

import { startDataLayer } from "./data-layer.js";
import type { DataLayer, DataLayerListener } from "./data-layer.js";
import { isList, wordOf } from "./items.js";
import type { Item } from "./items.js";
import { namedMembers } from "./page.js";
import type { BuiltIn, EventRun, ModuleRun } from "./satellite-types.js";
import type { ExtensionFactory } from "./satellite.js";

const defaultName = "adobeDataLayer";

/** The extension that loads and reads the Adobe Client Data Layer. */
export const createDataLayerExtension: ExtensionFactory = ({
  page,
  turbineFor,
}) => {
  const { host, undo } = page;
  const turbine = turbineFor("gcoe-adobe-client-data-layer");
  const { logger } = turbine;
  const { dataLayerName, injectLibrary } = turbine.getExtensionSettings();
  const name = wordOf(dataLayerName, defaultName);
  const globals = namedMembers(host);
  // SAFETY: The page decides what the name holds. The checks below test for a list.
  const named = () => globals[name] as Item;
  const layerOf = () => {
    const layer = named();
    // SAFETY: Every method that is not certain is optional in this type.
    return isList(layer) ? (layer as DataLayer) : undefined;
  };

  const layer = isList(host.adobeDataLayer) ? host.adobeDataLayer : [];
  host.adobeDataLayer = layer;
  if (name !== defaultName) {
    const other = layerOf();
    if (other) {
      layer.push((ready: DataLayer) => {
        for (const item of other) {
          ready.push(item);
        }
        Object.assign(host, { [name]: ready });
      });
    } else {
      logger.warn(
        `Could not use "${name}" instead of "adobeDataLayer", because the object does not exist!`
      );
    }
  }
  if (injectLibrary && !layer.getState) {
    undo(startDataLayer(layer));
  }

  const listen: EventRun = ({ eventKey, method, scope }, trigger) => {
    const events = new Map<Item, string>([
      ["allData", "adobeDataLayer:change"],
      ["allEvents", "adobeDataLayer:event"],
      ["specificEvent", wordOf(eventKey)],
    ]);
    const event = events.get(method);
    const handler: DataLayerListener = (message) =>
      trigger({
        afterState: {},
        beforeState: {},
        fullState: layerOf()?.getState?.(),
        message,
      });
    if (event) {
      layerOf()?.push((ready: DataLayer) =>
        ready.addEventListener?.(
          event,
          handler,
          scope === undefined ? {} : { scope: wordOf(scope) }
        )
      );
    }
  };
  const push: ModuleRun = ({ content }) => {
    const target = layerOf();
    if (!target) {
      logger.error(`Could not find the datalayer: ${name}`);
      return;
    }
    const item = parseValue(wordOf(content));
    if (item === undefined) {
      logger.error(`Could not push content into ${name}`);
      return;
    }
    target.push(item);
  };
  const modules = new Map<string, BuiltIn>([
    [
      "actions/pushToDatalayer",
      {
        displayName: "Push to Data Layer",
        name: "push-event-to-datalayer",
        run: push,
      },
    ],
    [
      "dataElements/datalayerComputedState",
      {
        displayName: "Data Layer Computed State",
        name: "datalayer-computed-state",
        run: ({ path }) => layerOf()?.getState?.(wordOf(path)),
      },
    ],
    [
      "events/datalayerPushListener",
      { displayName: "Data Pushed", event: listen, name: "datalayer-push" },
    ],
  ]);
  return {
    displayName: "Adobe Client Data Layer",
    use: (path) => modules.get(path.replaceAll(/^.*\/lib\/|\.js$/gu, "")),
  };
};
