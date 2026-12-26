import { compact, fieldsOf, numberOf, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

/** The numbers of the messages between the page and the service. */
const messageTypes = {
  bundle: 2,
  bundleReply: 5,
  failure: 3,
  page: 1,
  pageReply: 4,
};

export interface SocketReply {
  fields: Fields | undefined;
  /** How many characters the message had. */
  size: number;
  status: number;
}

interface Request {
  expected: number;
  /** The field of the reply that has the answer. */
  field: string;
  isSent: boolean;
  resolve: (reply: SocketReply) => void;
  text: string;
}

/** Send page views and bundles over one connection, which opens with the first of them. */
export class SocketTransport {
  readonly #requests = new Map<number, Request>();
  readonly #signal: AbortSignal;
  #next = 1;
  #socket: WebSocket | undefined;

  constructor(signal: AbortSignal) {
    this.#signal = signal;
    signal.addEventListener("abort", () => this.#close(), { once: true });
  }

  async page(host: string, page: Fields) {
    return await this.#ask(
      host,
      "Page",
      page,
      messageTypes.page,
      messageTypes.pageReply
    );
  }

  async bundle(host: string, bundle: Fields) {
    return await this.#ask(
      host,
      "Bundle",
      compact(bundle),
      messageTypes.bundle,
      messageTypes.bundleReply
    );
  }

  async #ask(
    host: string,
    field: string,
    content: Fields,
    type: number,
    expected: number
  ) {
    const number = this.#next;
    this.#next += 1;
    // oxlint-disable-next-line sort-keys -- Keep the order of the original.
    const text = JSON.stringify({ Cmd: type, [field]: content, Seq: number });
    const { promise, resolve } = Promise.withResolvers<SocketReply>();
    if (this.#signal.aborted) {
      return { fields: undefined, size: text.length, status: 0 };
    }
    this.#requests.set(number, {
      expected,
      field,
      isSent: false,
      resolve,
      text,
    });
    if (this.#socket) {
      this.#send();
    } else {
      this.#connect(host);
    }
    return await promise;
  }

  #connect(host: string) {
    const socket = new WebSocket(`wss://${host}/rec/sock`);
    this.#socket = socket;
    const onEnd = () => {
      if (this.#socket === socket) {
        this.#socket = undefined;
        // Requests that were not sent wait for the next connection.
        this.#fail(({ isSent }) => isSent);
      }
    };
    socket.addEventListener("open", () => this.#send());
    socket.addEventListener("message", ({ data }) => {
      this.#read(String(data));
      this.#send();
    });
    socket.addEventListener("close", onEnd);
    socket.addEventListener("error", onEnd);
  }

  #send() {
    const socket = this.#socket;
    if (socket?.readyState !== WebSocket.OPEN) {
      return;
    }
    for (const request of this.#requests.values()) {
      if (!request.isSent) {
        request.isSent = true;
        socket.send(request.text);
      }
    }
  }

  #read(text: string) {
    const reply = parseFields(text);
    const number = numberOf(reply?.Seq);
    const request =
      number === undefined ? undefined : this.#requests.get(number);
    if (!reply || !request || number === undefined) {
      return;
    }
    this.#requests.delete(number);
    const size = request.text.length;
    if (reply.Cmd === request.expected) {
      const fields = fieldsOf(reply[request.field]);
      request.resolve({ fields, size, status: 200 });
      return;
    }
    const failure =
      reply.Cmd === messageTypes.failure ? fieldsOf(reply.Fail) : {};
    request.resolve({
      fields: undefined,
      size,
      status: numberOf(failure.Status) ?? 0,
    });
  }

  #fail(concerns: (request: Request) => boolean) {
    for (const [number, request] of this.#requests) {
      if (concerns(request)) {
        this.#requests.delete(number);
        request.resolve({
          fields: undefined,
          size: request.text.length,
          status: 0,
        });
      }
    }
  }

  #close() {
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
    this.#fail(() => true);
  }
}
