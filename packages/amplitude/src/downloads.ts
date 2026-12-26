import { watchElements } from "./dom-watch.js";
import type { EventPlugin } from "./plugin.js";
import { labeled, named } from "./properties.js";

const files =
  /\.(?<extension>pdf|xlsx?|docx?|txt|rtf|csv|exe|key|pp(?:s|t|tx)|7z|pkg|rar|gz|zip|avi|mov|mp4|mpe?g|wmv|midi?|mp3|wav|wma)(?:\?.+)?$/u;

const parse = (address: string) => {
  try {
    return new URL(address, location.href);
  } catch {
    return null;
  }
};

/** Reports clicks on links to files. */
export const downloadsPlugin = (): EventPlugin => {
  let controller = new AbortController();
  return {
    name: "@amplitude/plugin-file-download-tracking-browser",
    setup(_settings, client) {
      controller = new AbortController();
      const { signal } = controller;
      watchElements("a", signal, (link) => {
        const address = parse(link.href);
        const extension =
          address && files.exec(address.href)?.groups?.extension;
        if (!extension) {
          return;
        }
        const report = () => {
          client.track(
            named("File Downloaded"),
            labeled({
              "File Extension": extension,
              "File Name": address.pathname,
              "Link ID": link.id,
              "Link Text": link.text,
              "Link URL": link.href,
            })
          );
        };
        link.addEventListener("click", report, { signal });
      });
    },
    teardown: () => controller.abort(),
  };
};
