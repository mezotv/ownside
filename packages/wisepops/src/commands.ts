import { isCallable } from "@ownside/core/callable";
import {
  fieldsOf,
  isDate,
  isFields,
  isFlag,
  isNumber,
  isText,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ActivityLog } from "./activity.js";
import type {
  CallbackListener,
  Callbacks,
  ListenOptions,
} from "./callbacks.js";
import type { Goals } from "./goals.js";
import type { Logger } from "./logger.js";
import type { PageData } from "./page-data.js";
import type { State } from "./state.js";
import type { Tracking } from "./tracking.js";

export interface WisepopsOptions {
  /** Look for campaigns on every address, only on the first page, or never. */
  autoPageview?: boolean | "init" | "url";
  /** Keep the state in browser storage instead of cookies. */
  browserStorage?: boolean;
  /** The longest cookie in bytes, from 512 to 3072. */
  cookieMaxSize?: number;
  /** How long cookies last in days, from 2 to 730. */
  cookieTTL?: number;
  /** Keep the state only for the browser session until consent. */
  defaultConsent?: "denied" | "granted";
  /** Look for campaigns as if the visitor had this address. */
  testIp?: string;
}
export type PropertyMode = boolean | { temporary?: boolean };
export type CommandArgument = CallbackListener | Value;

const longestName = 50;
const longestProperty = 305;
const maxRevenue = 1_000_000;
const cookieSizes = [512, 3072] as const;
const cookieDays = [2, 730] as const;
const cents = 100;

const textArgument = (value: CommandArgument) =>
  isCallable(value) ? "" : String(value ?? "");
const dataArgument = (value: CommandArgument): Value =>
  isCallable(value) ? undefined : value;
type OptionSetter = (value: Value) => void;
type Call = (args: CommandArgument[]) => void;
const parseAmount = (value: Value) =>
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- Pages also pass amounts such as "12.50 EUR".
  Number.parseFloat(String(value));
interface Parts {
  activity: ActivityLog;
  callbacks: Callbacks;
  goals: Goals;
  logger: Logger;
  /** Run a page view now, or only when the page wants automatic ones. */
  pageviews: { request: () => void; run: () => void };
  pageData: PageData;
  resolve: (event: string) => void;
  showDebug: () => void;
  state: State;
  tracking: Tracking;
}

/** The public commands of `window.wisepops`. */
export const createCommands = ({
  activity,
  callbacks,
  goals,
  logger,
  pageData,
  pageviews,
  resolve,
  showDebug,
  state,
  tracking,
}: Parts) => {
  const fail = (message: string) => logger.log("error", message);
  const warn = (message: string) => logger.log("warn", message);
  const shorten = (name: string) => {
    if (name.length > longestName) {
      warn(`The name cannot exceed ${longestName} characters`);
    }
    return name.slice(0, longestName);
  };
  const withinRange = (
    name: string,
    value: Value,
    [least, most]: readonly [number, number]
  ) => {
    const number = Number(value);
    if (Number.isInteger(number) && number >= least && number <= most) {
      return number;
    }
    warn(`${name} must be an integer between ${least} and ${most}`);
  };
  const checkProperties = (values: Fields, temporary: boolean): Fields => {
    const checked: Fields = {};
    for (const [name, value] of Object.entries(values)) {
      const isGroup = isFields(value) || Array.isArray(value);
      if (
        value === null ||
        value === undefined ||
        (isGroup && !Object.keys(value).length)
      ) {
        checked[name] = null;
      } else if (
        !(
          isGroup ||
          isText(value) ||
          isNumber(value) ||
          isFlag(value) ||
          isDate(value)
        )
      ) {
        fail(`Property "${name}" cannot have this type`);
      } else if (
        !temporary &&
        name.length + String(value).length > longestProperty
      ) {
        fail(`Property "${name}" is too long`);
      } else if (isGroup) {
        // Lists become records with the position as the key.
        checked[name] = checkProperties(
          Object.fromEntries(Object.entries(value)),
          temporary
        );
      } else {
        checked[name] = isDate(value) ? value.toJSON() : value;
      }
    }
    return checked;
  };
  const options = new Map<string, OptionSetter>(
    Object.entries<OptionSetter>({
      autoPageview(value) {
        if (!isFlag(value) && value !== "url" && value !== "init") {
          warn("autoPageview option must be a boolean, 'url' or 'init' value");
        }
        if (isFlag(value) || isText(value)) {
          pageData.setAutoPageview(value);
        }
      },
      browserStorage(value) {
        try {
          state.useBrowserStorage(Boolean(value));
        } catch {
          warn("Browser storage not available");
        }
      },
      cookieMaxSize(value) {
        const size = withinRange("cookieMaxSize", value, cookieSizes);
        if (size !== undefined) {
          state.setCookieSize(size);
        }
      },
      cookieTTL(value) {
        const days = withinRange("cookieTTL", value, cookieDays);
        if (days !== undefined) {
          state.setCookieDays(days);
        }
      },
      defaultConsent(value) {
        if (value === "granted" || value === "denied") {
          state.setDefaultConsent(value === "granted");
        } else {
          fail(`Invalid value for defaultConsent: "${String(value)}"`);
        }
      },
      testIp(value) {
        if (isText(value) && value.length > 6 && value.length < 41) {
          state.session.setTestIp(value);
        } else {
          fail(`Invalid IP address provided "${String(value)}"`);
        }
      },
    })
  );
  const classicGoal = (name: string | null, amount: Value) => {
    let revenue =
      isText(amount) || isNumber(amount) ? parseAmount(amount) : null;
    if (Number.isNaN(revenue)) {
      fail('Method "goal" accepts a revenue amount as optional 3rd parameter');
      revenue = null;
    }
    if (revenue && revenue > maxRevenue) {
      warn("The revenue cannot exceed 1,000,000");
      revenue = maxRevenue;
    }
    tracking.goal(name && shorten(name), revenue);
  };
  const actions = {
    /** Keep the state beyond the browser session. */
    consent(value: string) {
      if (value === "granted") {
        state.grant();
      } else {
        fail(`Unknown argument for consent "${value}"`);
      }
    },
    debug: showDebug,
    /** Look for campaigns that wait for a custom event. */
    event(name: string) {
      if (!name || !isText(name)) {
        fail('Method "event" requires an event name as 2nd parameter');
        return;
      }
      resolve(shorten(name));
    },
    /**
     * Report a conversion. A goal hash of the account counts with its revenue.
     * Any other name goes to the campaign that the visitor saw last.
     */
    goal(name: string | null = null, amount: Value = null) {
      const goal = goals.find(name);
      if (!goal) {
        classicGoal(isText(name) ? name : null, amount);
        return;
      }
      const revenue = isFields(amount)
        ? parseAmount(amount.revenue)
        : Number.NaN;
      activity.track("CONVERSION", {
        goalId: goal.hash,
        revenueCents: Number.isNaN(revenue)
          ? undefined
          : Math.round(revenue * cents),
      });
    },
    listen: callbacks.listen,
    log: logger.show,
    options(values: Fields) {
      for (const [name, value] of Object.entries(values)) {
        const apply = options.get(name);
        if (apply) {
          apply(value);
        } else {
          fail(`Unknown option "${name}"`);
        }
      }
    },
    pageview: pageviews.run,
    /** Set properties. `true` replaces them, `temporary` keeps them for this page. */
    properties(values: Fields, mode: PropertyMode = false) {
      if (!isFields(values)) {
        fail('Method "properties" requires an object as 2nd parameter');
        return;
      }
      const temporary =
        mode !== true && mode !== false && mode.temporary === true;
      const replace = mode === true ? "replace" : "merge";
      state.properties.set(
        checkProperties(values, temporary),
        temporary ? "temporary" : replace
      );
    },
    requestAutoPageview: pageviews.request,
  };
  const listen = ([name, first, second, third]: CommandArgument[]) => {
    const given = dataArgument(first);
    const settings = dataArgument(third);
    const id = isText(given) || isNumber(given) ? given : undefined;
    callbacks.listen(
      textArgument(name),
      isCallable(first) ? first : id,
      isCallable(second) ? second : undefined,
      // SAFETY: These are the listener options of the page. The browser checks them.
      (isFields(settings) ? settings : undefined) as ListenOptions | undefined
    );
  };
  const calls = new Map<string, Call>(
    Object.entries<Call>({
      consent: ([value]) => actions.consent(textArgument(value)),
      debug: () => actions.debug(),
      event: ([name]) => actions.event(textArgument(name)),
      goal([name, amount]) {
        const given = dataArgument(name);
        if (given && !isText(given)) {
          fail('Method "goal" accepts a goal name as optional 2nd parameter');
        }
        actions.goal(
          isText(given) && given ? given : null,
          dataArgument(amount)
        );
      },
      listen,
      log: ([level]) => actions.log(level ? textArgument(level) : undefined),
      options([values]) {
        actions.options(fieldsOf(dataArgument(values)));
      },
      pageview: () => actions.pageview(),
      properties([values, mode]) {
        const given = dataArgument(values);
        const how = dataArgument(mode);
        if (!isFields(given)) {
          fail('Method "properties" requires an object as 2nd parameter');
          return;
        }
        actions.properties(
          given,
          isFields(how) ? { temporary: Boolean(how.temporary) } : how === true
        );
      },
      requestAutoPageview: () => actions.requestAutoPageview(),
    })
  );
  return {
    actions,
    /** Run a call that a page made on the global. */
    call([command, ...args]: CommandArgument[]) {
      const name = dataArgument(command);
      if (!isText(name)) {
        return;
      }
      logger.log("debug", `Processing ${name}`);
      const run = calls.get(name);
      if (run) {
        run(args);
      } else {
        fail(`Unknown method "${name}"`);
      }
    },
  };
};
export type Commands = ReturnType<typeof createCommands>;
