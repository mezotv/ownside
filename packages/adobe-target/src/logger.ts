import { isHandler } from "./options.js";
import type { Callback, Option } from "./options.js";
import { pageStore } from "./storage.js";

export type LogValue = Option | Error;
export type MonitorData = Record<string, LogValue | LogValue[]>;
/** Receives what the client does, as `window.__alloyMonitors` entries do. */
export interface Monitor {
  onBeforeCommand?: (data: MonitorData) => void;
  onBeforeLog?: (data: MonitorData) => void;
  onBeforeNetworkRequest?: (data: MonitorData) => void;
  onCommandRejected?: (data: MonitorData) => void;
  onCommandResolved?: (data: MonitorData) => void;
  onContentHiding?: (data: MonitorData) => void;
  onContentRendering?: (data: MonitorData) => void;
  onInstanceConfigured?: (data: MonitorData) => void;
  onInstanceCreated?: (data: MonitorData) => void;
  onNetworkError?: (data: MonitorData) => void;
  onNetworkResponse?: (data: MonitorData) => void;
}
type Level = "error" | "info" | "warn";
export interface Notice {
  data?: MonitorData;
  detail?: LogValue[];
  level?: Level;
  message: string;
}

interface MonitoredWindow extends Window {
  __alloyMonitors?: Monitor[];
}

/** Whether debug output is on. The page address wins over the configuration. */
export const createDebugSwitch = (instance: string, signal: AbortSignal) => {
  const store = pageStore("sessionStorage", `instance.${instance}.`, signal);
  const saved = store.read("debug");
  let open = saved === null;
  let enabled = saved === "true";
  const set = (value: boolean) => {
    enabled = value;
    open = false;
    store.write("debug", String(value));
  };
  const requested = new URLSearchParams(location.search).get("alloy_debug");
  if (requested !== null) {
    set(requested.toLowerCase() === "true");
  }
  return {
    get enabled() {
      return enabled;
    },
    /** Apply the configured value unless this session already has one. */
    preset(value: boolean) {
      if (open) {
        enabled = value;
      }
    },
    set,
  };
};
export type DebugSwitch = ReturnType<typeof createDebugSwitch>;

export const createLogger = (
  debug: DebugSwitch,
  instanceName: string,
  componentName?: string
) => {
  const host: MonitoredWindow = window;
  const context = { instanceName, ...(componentName && { componentName }) };
  const prefix = `[${instanceName}]${componentName ? ` [${componentName}]` : ""}`;
  const monitors = () => host.__alloyMonitors ?? [];
  const notify = (method: keyof Monitor, data: MonitorData) => {
    for (const monitor of monitors()) {
      const receive: Callback | undefined = monitor[method];
      if (isHandler(receive)) {
        monitor[method]?.({ ...context, ...data });
      }
    }
  };
  const write = (level: Level, ...parts: LogValue[]) => {
    notify("onBeforeLog", { arguments: parts, level });
    if (debug.enabled) {
      console[level](prefix, ...parts);
    }
  };
  return {
    get enabled() {
      return monitors().length > 0 || debug.enabled;
    },
    error: (...parts: LogValue[]) => write("error", ...parts),
    info: (...parts: LogValue[]) => write("info", ...parts),
    /** Report a named step to monitors and then log it. */
    report(
      method: keyof Monitor,
      { data = {}, detail = [], level = "info", message }: Notice
    ) {
      notify(method, data);
      write(level, message, ...detail);
    },
    warn: (...parts: LogValue[]) => write("warn", ...parts),
  };
};
export type Logger = ReturnType<typeof createLogger>;
