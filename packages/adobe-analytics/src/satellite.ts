import { isItems, isList, isProcedure, isWord } from "./items.js";
import type { Item, Items } from "./items.js";
import type { Page } from "./page.js";
import { readSatelliteCookie, satelliteCookie } from "./satellite-cookie.js";
import { createLogger } from "./satellite-logger.js";
import { parseQuery, stringifyQuery } from "./satellite-query.js";
import { createRules } from "./satellite-rules.js";
import { createStorage } from "./satellite-storage.js";
import type {
  BuiltIn,
  Container,
  EventRun,
  Extension,
  ExtensionModule,
  ModuleRun,
  RuleComponent,
  Satellite,
  Turbine,
} from "./satellite-types.js";
import { createValues } from "./satellite-values.js";

/** A script that rules or extensions want to run. This library never loads it. */
export interface ScriptRequest {
  attributes: Record<string, string>;
  code: string;
  /** Where a downloaded property holds the code, such as `rules.RL1.actions.0.settings.source`. */
  name?: string;
  src?: string;
}
export type ScriptHook = (script: ScriptRequest) => Promise<void> | void;

/** Everything that the built-in extensions share. */
export interface SatelliteContext {
  company: NonNullable<Container["company"]>;
  onScript: ScriptHook;
  page: Page;
  satellite: Satellite;
  turbineFor: (extension: string) => Turbine;
}
/** An extension that is built in. */
export interface BuiltInExtension {
  displayName: string;
  /** Members that other extensions and the page may use. */
  shared?: Record<string, Item>;
  use: (path: string) => BuiltIn | undefined;
}
export type ExtensionFactory = (context: SatelliteContext) => BuiltInExtension;

const resolvePath = (from: string, relative: string) => {
  const parts = from.split("/").slice(0, -1);
  const file = relative.endsWith(".js") ? relative : `${relative}.js`;
  for (const part of file.split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part && part !== ".") {
      parts.push(part);
    }
  }
  return parts.join("/");
};

interface HostRules {
  company: NonNullable<Container["company"]>;
  source: string;
}
/** Properties can restrict the hosts that may serve them and take files from there. */
const hostResolver = ({ company, source }: HostRules) => {
  const allowed = company.cdnAllowList;
  if (!company.dynamicCdnEnabled || !isList(allowed) || !source) {
    return (address: string) => address;
  }
  const { host, hostname, protocol } = new URL(source, location.href);
  if (!allowed.includes(hostname)) {
    throw new Error(
      "This library is not authorized for this domain. Please contact your CSM for more information."
    );
  }
  return (address: string) =>
    `${protocol}//${host}/${address.replace(/^\//u, "")}`;
};
const decorate = (
  settings: Items,
  [name = "", ...rest]: string[],
  resolve: (address: string) => string
) => {
  const list = /^(?<key>[^[]*)\[.*\]/u.exec(name)?.groups?.key;
  const value = settings[list ?? name];
  if (!rest.length) {
    if (isWord(value)) {
      settings[name] = resolve(value);
    }
    return;
  }
  for (const item of list === undefined || !isList(value) ? [value] : value) {
    if (isItems(item)) {
      decorate(item, rest, resolve);
    }
  }
};

interface LoadedModule {
  exports: Item;
}
interface Provider {
  exportsOf: (path: string) => Item;
  require: (from: string, name: string) => Item;
  run: (path: string) => ModuleRun;
  shared: (name: string, moduleName: string) => Item;
  turbineFor: (name: string) => Turbine;
}

export interface SatelliteOptions {
  container: Container;
  extensions: ReadonlyMap<string, ExtensionFactory>;
  onScript: ScriptHook;
  /** The address that the page used to load the property. */
  source?: string | undefined;
}

/** Run a Tags property: its data elements, rules and extensions. */
export const createSatellite = (
  page: Page,
  { container, extensions, onScript, source = "" }: SatelliteOptions
): Satellite => {
  const { host, undo } = page;
  const company = container.company ?? {};
  const environment = container.environment ?? { stage: "production" };
  const property = container.property ?? {};
  const settings = property.settings ?? {};
  const buildInfo = container.buildInfo ?? {};
  const satellite = host._satellite ?? {};
  const logger = createLogger();
  const scripts = logger.named("Custom Script");
  const storage = createStorage(host, "localStorage", "com.adobe.reactor.");
  const debugListeners: ((enabled: boolean) => void)[] = [];
  const debugging = () => storage.get("debug") === "true";
  logger.enabled = debugging();
  const resolve = hostResolver({ company, source });

  const configured = new Map(Object.entries(container.extensions ?? {}));
  const built = new Map<string, BuiltInExtension>();
  const used = new Map<string, BuiltIn>();
  const loaded = new Map<string, LoadedModule>();
  const custom = new Map(
    [...configured].flatMap(([name, extension]) =>
      Object.entries(extension.modules ?? {}).map(
        ([path, module]) => [path, { extension, module, name }] as const
      )
    )
  );
  const ownerOf = (path: string) =>
    custom.get(path)?.name ??
    path.slice(0, path.search(/\/(?:dist|lib|src)\//u));

  const builtIn = (path: string) => {
    const known = used.get(path);
    if (known) {
      return known;
    }
    const module = built.get(ownerOf(path))?.use(path);
    if (module) {
      used.set(path, module);
    }
    return module;
  };
  // SAFETY: The provider is complete before anything reads a value.
  const provider = {} as Provider;
  const values = createValues(host, {
    dataElements: container.dataElements ?? {},
    emptyForMissing: Boolean(settings.undefinedVarsReturnEmpty),
    logger,
    moduleRun: (path) => provider.run(path),
  });
  Object.assign(provider, {
    /** Run the script of a module once and return what it exports. */
    exportsOf(path: string): Item {
      const own = builtIn(path);
      if (own) {
        return own.run ?? own.event;
      }
      const known = loaded.get(path);
      if (known) {
        return known.exports;
      }
      const found = custom.get(path);
      if (!found?.module.script) {
        throw new Error(`Module ${path} not found.`);
      }
      const module: LoadedModule = { exports: {} };
      const { script } = found.module;
      script.call(
        module.exports,
        module,
        module.exports,
        (name) => provider.require(path, name),
        provider.turbineFor(found.name)
      );
      loaded.set(path, module);
      return module.exports;
    },

    require(from: string, name: string): Item {
      if (name.startsWith("./") || name.startsWith("../")) {
        return provider.exportsOf(resolvePath(from, name));
      }
      // SAFETY: Modules may use these values, but this library never reads them back.
      const shared = new Map([
        ["cookie", { ...satelliteCookie }],
        ["document", document],
        [
          "load-script",
          async (address: string) => {
            await onScript({ attributes: {}, code: "", src: address });
          },
        ],
        ["object-assign", Object.assign],
        ["promise", Promise],
        ["query-string", { parse: parseQuery, stringify: stringifyQuery }],
        ["window", host],
      ] as [string, Item][]);
      const prefix = "@adobe/reactor-";
      const key = name.startsWith(prefix) ? name.slice(prefix.length) : "";
      if (!shared.has(key)) {
        throw new Error(`Cannot resolve module "${name}".`);
      }
      return shared.get(key);
    },

    /** A module as a function, with its file settings completed. */
    run(path: string): ModuleRun {
      const run = provider.exportsOf(path);
      if (!isProcedure(run)) {
        throw new Error("Module did not export a function.");
      }
      // SAFETY: Every exported function takes the settings and then an event or a trigger.
      return run as ModuleRun;
    },

    shared(name: string, moduleName: string): Item {
      const own = built.get(name)?.shared;
      if (own && Object.hasOwn(own, moduleName)) {
        return own[moduleName];
      }
      const extension = configured.get(name);
      const path = Object.entries(extension?.modules ?? {}).find(
        ([, module]) => module.shared && module.name === moduleName
      )?.[0];
      if (path) {
        return provider.exportsOf(path);
      }
      logger.error(
        extension
          ? `The module "${moduleName}" does not exist in the shared modules of the "${name}" extension`
          : `The extension "${name}" is not bundled with the library."`
      );
    },

    turbineFor(name: string): Turbine {
      const extension: Extension = configured.get(name) ?? {};
      const displayName =
        extension.displayName ?? built.get(name)?.displayName ?? name;
      return {
        buildInfo,
        get debugEnabled() {
          return debugging();
        },
        environment,
        getDataElementValue: (element, event) =>
          values.getDataElementValue(element, event),
        getExtensionSettings: () =>
          extension.settings ? values.replaceTokens(extension.settings) : {},
        getHostedLibFileUrl: (file) => {
          const base = resolve(extension.hostedLibFilesBaseUrl ?? "");
          return `${base}${buildInfo.minified ? file.replace(/(?=\.[^.]*$)/u, ".min") : file}`;
        },
        getSharedModule: (other, module) => provider.shared(other, module),
        logger: logger.named(displayName),
        onDebugChanged: (listener) => {
          debugListeners.push(listener);
        },
        property: {
          ...(property.id !== undefined && { id: property.id }),
          ...(property.name !== undefined && { name: property.name }),
        },
        propertySettings: settings,
        replaceTokens: (given, event) => values.replaceTokens(given, event),
      };
    },
  } satisfies Provider);
  const moduleOf = (path: string): ExtensionModule | undefined =>
    custom.get(path)?.module ?? builtIn(path);
  const completed = new WeakSet<RuleComponent>();
  const completePaths = (component: RuleComponent) => {
    const { modulePath: path } = component;
    if (completed.has(component)) {
      return;
    }
    completed.add(component);
    const files = custom.get(path)?.module.filePaths ?? [];
    const code = /^core\/.*actions.*\/customCode\.js$/u.test(path);
    for (const file of files) {
      const inline = file === "source" && !component.settings?.isExternal;
      if (component.settings && !(code && inline)) {
        decorate(component.settings, file.split("."), resolve);
      }
    }
  };

  const members: Satellite = {
    buildInfo,
    company,
    cookie: satelliteCookie,
    environment,
    getVar: (name, event) => values.getVar(name, event),
    getVisitorId: () => null,
    logger: scripts,
    notify(message, level) {
      logger.deprecation(
        "_satellite.notify is deprecated. Please use the `_satellite.logger` API."
      );
      const levels = ["info", "warn", "error"] as const;
      scripts[levels[(level ?? 0) - 3] ?? "log"](message);
    },
    pageBottom() {
      // The page lifecycle of the Core extension replaces this.
    },
    property: {
      ...(property.id !== undefined && { id: property.id }),
      ...(property.name !== undefined && { name: property.name }),
    },
    readCookie(name) {
      logger.deprecation(
        `_satellite.readCookie is deprecated. Please use _satellite.cookie.get("${name}").`
      );
      return readSatelliteCookie(name);
    },
    removeCookie(name) {
      logger.deprecation(
        `_satellite.removeCookie is deprecated. Please use _satellite.cookie.remove("${name}").`
      );
      satelliteCookie.remove(name);
    },
    setCookie(name, value, days) {
      logger.deprecation(
        `_satellite.setCookie is deprecated. Please use _satellite.cookie.set("${name}", "${value}"${days ? `, { expires: ${days} }` : ""}).`
      );
      satelliteCookie.set(name, value, days ? { expires: days } : {});
    },
    setDebug(enabled) {
      if (debugging() !== enabled) {
        storage.set("debug", enabled);
        logger.enabled = enabled;
        for (const listener of debugListeners) {
          listener(enabled);
        }
      }
    },
    setVar: (name, value) => values.setVar(name, value),
    track(identifier) {
      logger.log(`"${identifier}" does not match any direct call identifiers.`);
    },
  };
  Object.assign(satellite, members);
  let warned = false;
  Object.defineProperty(satellite, "_container", {
    configurable: true,
    get() {
      if (!warned) {
        warned = true;
        logger.warn(
          "_satellite._container may change at any time and should only be used for debugging."
        );
      }
      return container;
    },
  });
  host._satellite = satellite;
  // Another copy of the library on this page stops when it sees this mark.
  host.__satelliteLoaded = true;
  undo(() => {
    delete host.__satelliteLoaded;
    if (host._satellite === satellite) {
      delete host._satellite;
    }
  });

  const context: SatelliteContext = {
    company,
    onScript,
    page,
    satellite,
    turbineFor: provider.turbineFor,
  };
  const rules = container.rules ?? [];
  const paths = new Set([
    ...custom.keys(),
    ...Object.values(container.dataElements ?? {}).map(
      ({ modulePath }) => modulePath
    ),
    ...rules
      .flatMap(({ actions = [], conditions = [], events = [] }) => [
        ...actions,
        ...conditions,
        ...events,
      ])
      .map(({ modulePath }) => modulePath),
  ]);
  const needed = new Set([...configured.keys(), ...[...paths].map(ownerOf)]);
  for (const [name, create] of extensions) {
    if (needed.has(name)) {
      try {
        built.set(name, create(context));
      } catch (error) {
        logger.error(`Error initializing extension ${name}. ${String(error)}`);
      }
    }
  }
  for (const path of paths) {
    try {
      provider.exportsOf(path);
    } catch (error) {
      logger.error(`Error initializing module ${path}. ${String(error)}`);
    }
  }
  createRules(
    page,
    logger,
    satellite,
    values,
    {
      displayName: (path) => moduleOf(path)?.displayName ?? path,
      eventRun(path) {
        // SAFETY: A rule only lists modules that take a trigger under its events.
        return provider.exportsOf(path) as EventRun;
      },
      execute(component, event) {
        const run = provider.run(component.modulePath);
        completePaths(component);
        return run(
          values.replaceTokens(component.settings ?? {}, event),
          event
        );
      },
      type: (path) => `${ownerOf(path)}.${moduleOf(path)?.name}`,
    },
    Boolean(settings.ruleComponentSequencingEnabled)
  ).connect(rules);
  return satellite;
};
