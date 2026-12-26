import { seconds } from "./clock.js";
import { inspect, isString } from "./detail.js";
import type { Detail } from "./detail.js";
import type { Hub } from "./hub.js";
import { patch } from "./patch.js";

export interface XhrData {
  method: string;
  url: string;
  request_headers: Record<string, string>;
  status_code?: number;
  body?: Detail;
  __span?: string;
}
export interface XhrSignal {
  data: XhrData;
  startTimestamp: number;
  endTimestamp?: number;
  virtualError?: Error;
  xhr: XMLHttpRequest;
}
const milliseconds = () => seconds() * 1000;

const readUrl = (url: Detail) => {
  try {
    return String(url);
  } catch {
    // An object without a text form cannot be opened either.
  }
};

const known = new WeakMap<XMLHttpRequest, XhrData>();
/** What the page asked for with this request. */
export const xhrDataOf = (xhr: XMLHttpRequest) => known.get(xhr);

/** Report the start and the end of XMLHttpRequest calls. */
export const watchXhr = (
  hub: Hub,
  handler: (signal: XhrSignal) => void,
  early = false
) => {
  hub.topics.subscribe("xhr", handler, early);
  hub.topics.once("xhr", () => {
    const host = XMLHttpRequest.prototype;
    const follow = (xhr: XMLHttpRequest, data: XhrData) => {
      const virtualError = new Error("XMLHttpRequest");
      const startTimestamp = milliseconds();
      let finished = false;
      const onChange = () => {
        if (xhr.readyState !== XMLHttpRequest.DONE || finished) {
          return;
        }
        finished = true;
        xhr.removeEventListener("readystatechange", onChange);
        data.status_code = xhr.status;
        hub.topics.publish("xhr", {
          data,
          endTimestamp: milliseconds(),
          startTimestamp,
          virtualError,
          xhr,
        });
      };
      // The page's handler may start more work, so report before it runs.
      const own = xhr.onreadystatechange;
      if (own) {
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- replaces the page's handler to run before it
        xhr.onreadystatechange = (event) => {
          onChange();
          own.call(xhr, event);
        };
      } else {
        xhr.addEventListener("readystatechange", onChange, {
          signal: hub.signal,
        });
      }
    };
    patch(
      hub,
      host,
      "open",
      (original) =>
        new Proxy(original, {
          apply(
            target,
            xhr: XMLHttpRequest,
            args: Parameters<XMLHttpRequest["open"]>
          ) {
            const [method, address] = args;
            const url = readUrl(inspect(address));
            if (isString(inspect(method)) && method && url) {
              const data: XhrData = {
                method: method.toUpperCase(),
                request_headers: {},
                url,
              };
              known.set(xhr, data);
              follow(xhr, data);
            }
            target.apply(xhr, args);
          },
        })
    );
    patch(
      hub,
      host,
      "setRequestHeader",
      (original) =>
        function setRequestHeader(this: XMLHttpRequest, name, value) {
          const data = known.get(this);
          if (data && isString(inspect(name)) && isString(inspect(value))) {
            data.request_headers[name.toLowerCase()] = value;
          }
          original.call(this, name, value);
        }
    );
    patch(
      hub,
      host,
      "send",
      (original) =>
        new Proxy(original, {
          apply(
            target,
            xhr: XMLHttpRequest,
            args: Parameters<XMLHttpRequest["send"]>
          ) {
            const data = known.get(xhr);
            if (data) {
              if (args[0] !== undefined) {
                data.body = inspect(args[0]);
              }
              const startTimestamp = milliseconds();
              hub.topics.publish("xhr", { data, startTimestamp, xhr });
            }
            target.apply(xhr, args);
          },
        })
    );
  });
};
