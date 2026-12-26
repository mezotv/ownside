import { objectOf, inspect, isPrimitive, isString, member } from "./detail.js";
import type { Detail } from "./detail.js";
import type { BreadcrumbHint } from "./events.js";
import { isRequest } from "./instrument-fetch.js";
import { xhrDataOf } from "./instrument-xhr.js";

const originalBody = Symbol.for("sentry__originalRequestBody");

const formText = (form: FormData) =>
  // SAFETY: A form with files is written as "[object File]", like the browser does.
  new URLSearchParams(form as never).toString();
export const textOfBody = (body: Detail | BodyInit): string | undefined => {
  const given = inspect(body);
  if (isString(given)) {
    return given;
  }
  if (body instanceof URLSearchParams) {
    return body.toString();
  }
  return body instanceof FormData ? formText(body) : undefined;
};

export const argumentsOf = (hint: BreadcrumbHint): Detail[] => {
  const input = inspect(hint.input);
  return Array.isArray(input) ? input : [];
};
export const requestBody = ([input, init]: Detail[]): Detail => {
  if (!isPrimitive(init) && "body" in objectOf(init)) {
    return member(init, "body");
  }
  if (isRequest(input)) {
    const { [originalBody]: body }: { [originalBody]?: Detail } =
      objectOf(input);
    return body;
  }
  return undefined;
};
/** The text that a request sent, for either kind of request. */
export const sentText = (hint: BreadcrumbHint) => {
  const { xhr } = hint;
  return textOfBody(
    xhr instanceof XMLHttpRequest
      ? xhrDataOf(xhr)?.body
      : requestBody(argumentsOf(hint))
  );
};

/** Remember the body given to a Request, because it cannot be read later. */
export const rememberRequestBodies = () => {
  const native = globalThis.Request;
  const wrapper = new Proxy(native, {
    construct(target, args: ConstructorParameters<typeof Request>, newTarget) {
      const request: Request = Reflect.construct(target, args, newTarget);
      const body = args[1]?.body;
      if (body !== undefined && body !== null) {
        Object.assign(request, { [originalBody]: body });
      }
      return request;
    },
  });
  globalThis.Request = wrapper;
  return () => {
    if (globalThis.Request === wrapper) {
      globalThis.Request = native;
    }
  };
};
