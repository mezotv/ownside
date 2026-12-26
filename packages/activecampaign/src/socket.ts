import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { protocol } from "./connection.js";
import type { Connection, ConnectionOptions } from "./connection.js";

const closeAction = 7;

export const openSocket = (options: ConnectionOptions): Connection => {
  const query = new URLSearchParams({
    access_token: options.token(),
    format: "json",
    ...protocol,
  });
  const life = new AbortController();
  const { signal } = life;
  const socket = new WebSocket(`wss://${options.host}/?${query}`);
  socket.addEventListener(
    "message",
    ({ data }) => {
      const frame = parseFields(String(data));
      if (frame) {
        options.onFrame(frame);
      }
    },
    { signal }
  );
  socket.addEventListener("close", () => options.onLost(), { signal });
  const send = (frame: Fields) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(frame));
    }
  };
  return {
    close() {
      life.abort();
      socket.close();
    },
    leave: () => send({ action: closeAction }),
    send,
  };
};
