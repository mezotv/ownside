import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields } from "@ownside/core/values";

import type { Agent } from "./agent.js";
import { errorOf } from "./context.js";
import { isAnonymousId, placeholderVisitor } from "./identity.js";

export interface InstallFinding {
  message: string;
  type: string;
  value?: Value;
}
type Level = "error" | "log" | "warn";
interface Finding extends InstallFinding {
  level: Level;
}
const exampleAccount = "ACCOUNT-UNIQUE-ID";
const kinds = ["visitor", "account", "parentAccount"];

const describeKind = (kind: string, fields: Fields): Finding[] => {
  const names = Object.keys(fields);
  if (names.length === 0) {
    return kind === "parentAccount"
      ? []
      : [
          {
            level: "warn",
            message: `No ${kind} metadata found. Learn more about metadata here: http://help.pendo.io/resources/support-library/installation/metadata.html`,
            type: `${kind}MetaData`,
          },
        ];
  }
  const lower = names.map((name) => name.toLowerCase());
  const doubles = new Set(
    lower.filter((name, index) => lower.indexOf(name) !== index)
  );
  return [
    ...[...doubles].map((name): Finding => ({
      level: "warn",
      message:
        "Keys will be lowercased and any duplicates overwritten. Please choose unique key names for:",
      type: `${kind}MetadataConflict`,
      value: name,
    })),
    ...Object.entries(fields).map(([name, value]): Finding => {
      const type = `${kind}Metadata`;
      if (isFields(value)) {
        return {
          level: "warn",
          message: `${name} is an object and will be ignored.`,
          type,
          value,
        };
      }
      return Array.isArray(value) &&
        value.some((item) => isFields(item) || Array.isArray(item))
        ? {
            level: "warn",
            message: `${name} contains object values. The objects will be ignored.`,
            type,
            value,
          }
        : { level: "log", message: `${name}:`, type, value };
    }),
  ];
};
const findInstall = (agent: Agent | undefined): Finding[] => {
  const visitor = agent?.identity.visitor();
  const account = agent?.identity.account();
  const metadata = agent?.metadata.current() ?? {};
  const found: (Finding | false)[] = [
    !agent && {
      level: "error",
      message:
        "No Pendo public app ID configured. Make sure to call pendo.initialize() with a valid Pendo public app ID.",
      type: "publicAppId",
    },
    isAnonymousId(visitor) && {
      level: "warn",
      message:
        'The current visitor is not identified and will be treated as "anonymous". Is this expected? (You might have used "VISITOR-UNIQUE-ID" as the visitor ID)',
      type: "isAnonymousVisitor",
    },
    visitor === placeholderVisitor && {
      level: "error",
      message:
        "The current visitor ID matches the example visitor ID from the Pendo installation instructions.",
      type: "isDefaultVisitor",
    },
    !account && {
      level: "warn",
      message:
        "The current visitor is not associated with an account. Is this expected?",
      type: "noVisitorInAccount",
    },
    account === exampleAccount && {
      level: "error",
      message:
        "The current account ID matches the example account ID from the Pendo installation instructions.",
      type: "exampleAccountId",
    },
    agent?.config.flag("disableCookies") === true && {
      level: "warn",
      message: "Cookies are disabled in Pendo config. Is this expected?",
      type: "disableCookies",
    },
  ];
  return [
    ...found.filter((item) => item !== false),
    ...kinds.flatMap((kind) => describeKind(kind, fieldsOf(metadata[kind]))),
  ];
};
interface UrlFinding {
  method?: "error";
  msg: string;
  type?: string;
  value: string;
}
const findAddress = (agent: Agent | undefined): UrlFinding[] => {
  const found: UrlFinding[] = [];
  const shown = agent?.address.current() ?? location.href;
  if (shown !== location.href) {
    found.push({
      msg: "URL has been customized. This will affect data collection, guide requests, and reload tests.",
      type: "customizedUrl",
      value: shown,
    });
  }
  try {
    const sent = agent?.address.externalize() ?? shown;
    if (sent !== shown) {
      found.push({
        msg: "URL has been sanitized. This will affect sending data and guides requests.",
        type: "sanitizedUrl",
        value: sent,
      });
    }
  } catch (error) {
    found.push({
      method: "error",
      msg: "Error getting Externalized URL",
      value: errorOf(error).message,
    });
  }
  return found;
};
const findGlobals = () => [
  ...(document.querySelectorAll("iframe, frame").length === window.frames.length
    ? []
    : ["Pendo has detected that window.frames.length has been modified"]),
  ...(window.Event?.prototype
    ? []
    : ["Pendo has detected that window.Event has been modified"]),
];
/** The browser functions that Pendo relies on. */
const natives: { names?: string[]; owner: object; title: string }[] = [
  { owner: Object.prototype, title: "Object | Prototype" },
  { names: ["create", "getOwnPropertyNames"], owner: Object, title: "Object" },
  { owner: Number.prototype, title: "Number | Prototype" },
  { owner: String.prototype, title: "String | Prototype" },
  { owner: Function.prototype, title: "Function | Prototype" },
  { owner: Boolean.prototype, title: "Boolean | Prototype" },
  { owner: Array.prototype, title: "Array | Prototype" },
  { owner: Date.prototype, title: "Date | Prototype" },
  { owner: RegExp.prototype, title: "RegExp | Prototype" },
  { names: ["parse", "stringify"], owner: JSON, title: "JSON" },
  { owner: Math, title: "Math" },
  // oxlint-disable-next-line promise/spec-only -- This is the prototype itself, not a method.
  { owner: Promise.prototype, title: "Promise | Prototype" },
  {
    names:
      "alert atob btoa cancelAnimationFrame clearInterval clearTimeout close confirm getComputedStyle getSelection open postMessage prompt requestAnimationFrame scroll scrollBy scrollTo setInterval setTimeout stop XMLHttpRequest decodeURI decodeURIComponent encodeURI encodeURIComponent".split(
        " "
      ),
    owner: globalThis,
    title: "Window",
  },
];
const isReplaced = (member: PropertyDescriptor | undefined) => {
  const found: Value = member?.value;
  return (
    isCallable(found) &&
    !Function.prototype.toString.call(found).includes("[native code]")
  );
};
const findMethods = () => {
  const implementations = natives
    .map(({ names, owner, title }) => ({
      nativeType: title,
      nonNativeImplementations: (
        names ?? Object.getOwnPropertyNames(owner)
      ).filter((name) =>
        isReplaced(Object.getOwnPropertyDescriptor(owner, name))
      ),
    }))
    .filter(
      ({ nonNativeImplementations }) => nonNativeImplementations.length > 0
    );
  return { hasNonNativeMethods: implementations.length > 0, implementations };
};
const inGroup = (title: string, print: () => void) => {
  console.group(title);
  print();
  console.groupEnd();
};
const print = ({ level, message, value }: Finding) => {
  if (value === undefined) {
    console[level](message);
  } else {
    console[level](message, value);
  }
};
/** What page developers call to check an installation. With true they return findings. */
export const createPageChecks = (agent: () => Agent | undefined) => {
  const checks = {
    validateBuiltInGlobals(returns?: boolean) {
      const found = findGlobals();
      if (found.length === 0) {
        return;
      }
      if (returns) {
        return found;
      }
      inGroup("Global variables:", () => {
        for (const message of found) {
          console.warn(message);
        }
      });
    },
    validateEnvironment(returns?: boolean) {
      const results = {
        globals: checks.validateBuiltInGlobals(returns),
        install: checks.validateInstall(returns),
        url: checks.validateUrl(returns),
      };
      return returns
        ? { ...results, methods: checks.validateNativeMethods(returns) }
        : undefined;
    },
    validateInstall(returns?: boolean): InstallFinding[] | undefined {
      const found = findInstall(agent());
      if (returns) {
        return found.map(({ message, type, value }) => ({
          message,
          type,
          value,
        }));
      }
      inGroup("Pendo Install Validation", () => {
        for (const finding of found) {
          print(finding);
        }
      });
    },
    validateNativeMethods(returns?: boolean) {
      const found = findMethods();
      if (returns) {
        return found;
      }
      inGroup("Native javascript method check:", () => {
        if (!found.hasNonNativeMethods) {
          console.log("Environment uses native javascript implementations");
          return;
        }
        console.warn(
          "Pendo has detected that your application may be changing native javascript functionality. We suggest consulting an engineer or your CSM to better understand if these changes will negatively impact Pendo's ability to function properly"
        );
        for (const {
          nativeType,
          nonNativeImplementations,
        } of found.implementations) {
          console.warn(
            `${nativeType} | Contains the following non-native implementations:`,
            nonNativeImplementations.toSorted().join(", ")
          );
        }
      });
    },
    validateUrl(returns?: boolean) {
      const found = findAddress(agent());
      if (returns) {
        return found;
      }
      inGroup("URL Validation", () => {
        console.log("Browser URL:", location.href);
        for (const { method = "warn", msg, value } of found) {
          console[method](`${msg}\n${value}`);
        }
      });
    },
  };
  return checks;
};
