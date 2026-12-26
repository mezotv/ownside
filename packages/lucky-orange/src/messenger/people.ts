import { quietly } from "@ownside/core/async";
import { fieldsOf, isFields, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Context } from "../context.js";
import type { Presence } from "../presence.js";
import { fixPictures } from "./service.js";
import type { Service } from "./service.js";

export interface Person {
  id: string;
  image: string | undefined;
  isAvailable: boolean;
  label: string;
  title: string;
}
const readPerson = (value: Value): Person | undefined => {
  const { displayName, id, image, name, title } = fieldsOf(value);
  return textOf(id)
    ? {
        id: String(id),
        image: textOf(image),
        isAvailable: false,
        label: textOf(displayName) || textOf(name) || "",
        title: textOf(title) ?? "",
      }
    : undefined;
};

export interface PeopleParts {
  onChange: () => void;
  presence: Presence | undefined;
  service: Service;
}
/** The operators of a site, and who of them is at work. */
export const createPeople = (
  { bus, settings, signal }: Context,
  { onChange, presence, service }: PeopleParts
) => {
  const people = new Map<string, Person>();
  const asked = new Set<string>();
  const available = () =>
    [...people.values()].filter(({ isAvailable }) => isAvailable);
  const add = (value: Value) => {
    const person = readPerson(value);
    if (!person || people.has(person.id)) {
      return;
    }
    people.set(person.id, person);
    presence?.on(`user/${person.id}/presence`, (payload: Fields) => {
      const isAvailable =
        payload.state === "available" &&
        listOf(fieldsOf(payload.meta).sites).includes(settings.getSiteId());
      if (isAvailable !== person.isAvailable) {
        person.isAvailable = isAvailable;
        const userCount = available().length;
        bus.emit("Chat Availability Changed", {
          available: userCount > 0,
          userCount,
        });
        onChange();
      }
    });
  };
  for (const user of listOf(fixPictures(settings.get("users")))) {
    add(user);
  }
  return {
    available,
    get: (id: string) => people.get(id),
    /** Ask for an operator who is not part of the settings. */
    async lookUp(id: string) {
      if (people.has(id) || asked.has(id)) {
        return;
      }
      asked.add(id);
      const user = await quietly(service.get(`users/${id}`));
      if (isFields(user) && !signal.aborted) {
        add(user);
        presence?.on(`users/${id}/#`, () => {
          // The original follows changes of this operator but does not use them.
        });
        onChange();
      }
    },
    /** Up to three operators for a header. Those at work come first. */
    sample: () =>
      [...people.values()]
        .toSorted(
          (left, right) => Number(right.isAvailable) - Number(left.isAvailable)
        )
        .slice(0, 3),
  };
};
export type People = ReturnType<typeof createPeople>;
