import { isCallable } from "@ownside/core/callable";
import type { Fields } from "@ownside/core/values";

type Target<Item extends Element, Result> =
  | Result
  | ((element: Item) => Result);
/** One element, or a list such as a NodeList or a jQuery collection. */
export type Elements<Item extends Element> =
  | Item
  | Iterable<Item>
  | null
  | undefined;
export type EventName<Item extends Element> = Target<Item, string>;
export type EventFields<Item extends Element> = Target<
  Item,
  Fields | undefined
>;

export interface LinkContext {
  /** Run a task once the event had time to leave. */
  afterwards: (task: () => void) => void;
  signal: AbortSignal;
  track: (event: string, properties?: Fields) => void;
}

const listOf = <Item extends Element>(
  elements: Elements<Item>,
  method: string
) => {
  const list = elements instanceof Element ? [elements] : [...(elements ?? [])];
  for (const element of list) {
    if (!(element instanceof Element)) {
      throw new TypeError(`Must pass HTMLElement to \`clearbit.${method}\`.`);
    }
  }
  return list;
};
const nameFor = <Item extends Element>(
  target: EventName<Item>,
  element: Item
) => (isCallable(target) ? target(element) : target);
const fieldsFor = <Item extends Element>(
  target: EventFields<Item>,
  element: Item
) => (isCallable(target) ? target(element) : target);

const addressOf = (element: Element) =>
  element.getAttribute("href") ||
  element.getAttributeNS("http://www.w3.org/1999/xlink", "href") ||
  element.getAttribute("xlink:href");
const opensElsewhere = (element: Element, click: MouseEvent) =>
  element.getAttribute("target") === "_blank" ||
  click.metaKey ||
  click.altKey ||
  click.ctrlKey ||
  click.shiftKey ||
  click.button === 1;

/** Track clicks. A link that leaves the page is followed after the event. */
export const trackLinks = <Item extends Element>(
  elements: Elements<Item>,
  event: EventName<Item>,
  properties: EventFields<Item>,
  { afterwards, signal, track }: LinkContext
) => {
  for (const element of listOf(elements, "trackLink")) {
    element.addEventListener(
      "click",
      (click) => {
        track(nameFor(event, element), fieldsFor(properties, element));
        const address = addressOf(element);
        if (
          address &&
          click instanceof MouseEvent &&
          !opensElsewhere(element, click)
        ) {
          click.preventDefault();
          afterwards(() => {
            location.href = address;
          });
        }
      },
      { signal }
    );
  }
};

type FormLibrary = (form: HTMLFormElement) => {
  off?: (name: "submit", listener: (event: Event) => void) => void;
  submit: (listener: (event: Event) => void) => void;
};
interface FormPage extends Window {
  Zepto?: FormLibrary;
  jQuery?: FormLibrary;
}
/** Track submissions. The form is submitted again, without events, afterwards. */
export const trackForms = (
  forms: Elements<HTMLFormElement>,
  event: EventName<HTMLFormElement>,
  properties: EventFields<HTMLFormElement>,
  { afterwards, signal, track }: LinkContext
) => {
  const page: FormPage = window;
  const library = page.jQuery ?? page.Zepto;
  for (const form of listOf(forms, "trackForm")) {
    const listener = (submission: Event) => {
      submission.preventDefault();
      track(nameFor(event, form), fieldsFor(properties, form));
      afterwards(() => form.submit());
    };
    if (library) {
      const bound = library(form);
      bound.submit(listener);
      signal.addEventListener("abort", () => bound.off?.("submit", listener), {
        once: true,
      });
    } else {
      form.addEventListener("submit", listener, { signal });
    }
  }
};
