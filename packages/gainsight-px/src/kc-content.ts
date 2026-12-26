import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, listOf, textOf } from "@ownside/core/values";

/** An engagement, article, link or function that the knowledge center lists. */
export interface Entry {
  article: Fields;
  /** The category it is listed under. */
  category: string;
  description: string;
  engagementId: string;
  id: string;
  image: string | undefined;
  isDone: boolean;
  isUnseen: boolean;
  link: Fields;
  name: string;
  /** The recommendation or the task list it is listed in. */
  recommendation?: string | undefined;
  taskList?: string | undefined;
  target: string;
  type: string;
}
export interface Category {
  description: string;
  entries: Entry[];
  icon: string | undefined;
  id: string;
  name: string;
}
export type Item = Category | Entry;
export const isCategory = (item: Item): item is Category => "entries" in item;

export interface Group {
  id: string;
  items: Item[];
  layout: string;
  ruleSets: Value;
  sequence: number;
  showsImages: boolean;
  subtitle: string;
  title: string;
  widgetId: string;
}
export interface TaskList {
  entries: Entry[];
  id: string;
  isSequential: boolean;
  ruleSets: Value;
  sequence: number;
  subtitle: string;
  title: string;
}
export interface Person {
  email: string;
  image: string | undefined;
  name: string;
}
/** How much of the content a person has completed. */
export interface Progress {
  done: number;
  isShare: boolean;
  text: string;
  total: number;
}
export interface CenterContent {
  entries: Entry[];
  groups: Group[];
  person: Person;
  progress: Progress;
  quickLinks: Group;
  recommendations: Group[];
  taskLists: TaskList[];
  widgets: Fields[];
}

export const recordsOf = (value: Value) =>
  listOf(value).map((item) => fieldsOf(item));
const plainText = (value: Value) => textOf(value) ?? "";
const placeOf = ({ sequence }: Fields) => (isNumber(sequence) ? sequence : 0);
export const bySequence = (value: Value) =>
  recordsOf(value).toSorted((one, other) => placeOf(one) - placeOf(other));

/** These open something outside of PX, so PX does not know who has seen them. */
const untracked = new Set(["CUSTOM_LINK", "FUNC_CALL", "LINK"]);
const isUnseen = ({ entryType, viewStatus }: Fields) =>
  viewStatus === "NOT_VIEWED" && !untracked.has(plainText(entryType));
export const entryOf = (fields: Fields): Entry => ({
  article: fieldsOf(fields.article),
  category: "",
  description: plainText(fields.description),
  engagementId: plainText(fields.engagementId),
  id: plainText(fields.id),
  image: textOf(fields.imageUrl),
  isDone: fields.viewStatus === "COMPLETED",
  isUnseen: isUnseen(fields),
  link: fieldsOf(fields.kcLink),
  name: plainText(fields.displayName),
  target: plainText(fields.absoluteTargetUrl),
  type: plainText(fields.entryType),
});

interface Placed {
  item: Item | undefined;
  place: number;
}
/** Turns the lists of an answer into items with their entries filled in. */
const createReader = (entries: Entry[], categories: Fields[]) => {
  const known = new Map(entries.map((entry) => [entry.id, entry]));
  const entriesIn = (value: Value, extra?: Partial<Entry>) =>
    bySequence(value)
      .map(({ id }) => known.get(plainText(id)))
      .filter((entry) => entry !== undefined)
      .map((entry): Entry => ({ ...entry, ...extra }));
  const categoryOf = (
    { category, contentEntries }: Fields,
    extra?: Partial<Entry>
  ) => {
    const { id, sequence } = fieldsOf(category);
    const key = plainText(id);
    const found = categories.find((item) => item.id === id) ?? {};
    const item: Category = {
      description: plainText(found.subtitle),
      entries: entriesIn(contentEntries, { ...extra, category: key }),
      icon: textOf(found.icon),
      id: key,
      name: plainText(found.name),
    };
    return { item, place: placeOf({ sequence }) };
  };
  /** Entries and categories share one order. */
  const itemsIn = (content: Value, extra?: Partial<Entry>): Item[] =>
    recordsOf(content)
      .flatMap((part): Placed[] =>
        part.category
          ? [categoryOf(part, extra)]
          : bySequence(part.contentEntries).map((place) => ({
              item: entriesIn([place], extra)[0],
              place: placeOf(place),
            }))
      )
      .toSorted((one, other) => one.place - other.place)
      .map(({ item }) => item)
      .filter((item) => item !== undefined);
  return { entriesIn, itemsIn };
};
type Reader = ReturnType<typeof createReader>;

const groupOf = (
  fields: Fields,
  { itemsIn }: Reader,
  extra?: Partial<Entry>
): Group => ({
  id: plainText(fields.id),
  items: itemsIn(fields.content, extra),
  layout: textOf(fields.layout) ?? "LIST",
  ruleSets: fields.ruleSets,
  sequence: placeOf(fields),
  showsImages: Boolean(fields.showImageIcon),
  subtitle: plainText(fields.subtitle),
  title: plainText(fields.title),
  widgetId: plainText(fields.widgetId),
});
const taskListOf = (fields: Fields, { entriesIn }: Reader): TaskList => {
  const id = plainText(fields.id);
  return {
    entries: recordsOf(fields.content).flatMap(({ contentEntries }) =>
      entriesIn(contentEntries, { taskList: id })
    ),
    id,
    isSequential: Boolean(fields.enableSequentialTasks),
    ruleSets: fields.ruleSets,
    sequence: placeOf(fields),
    subtitle: plainText(fields.subtitle),
    title: plainText(fields.title),
  };
};
const personOf = (value: Value): Person => {
  const { email, firstName, imageUrl, lastName } = fieldsOf(value);
  return {
    email: plainText(email),
    image: textOf(imageUrl),
    name: [firstName, lastName].filter(Boolean).join(" "),
  };
};

const progressOf = (value: Value): Progress => {
  const { done, text, total, unit } = fieldsOf(value);
  return {
    done: isNumber(done) ? done : 0,
    isShare: unit === "PERCENTAGE",
    text: plainText(text),
    total: isNumber(total) ? total : 0,
  };
};

/** Read what a knowledge center lists from the answer of PX. */
export const centerContentOf = (answer: Fields): CenterContent => {
  const entries = recordsOf(answer.entries).map((item) => entryOf(item));
  const reader = createReader(entries, recordsOf(answer.categories));
  return {
    entries,
    groups: recordsOf(answer.contentGroups).map((item) =>
      groupOf(item, reader)
    ),
    person: personOf(answer.userData),
    progress: progressOf(answer.progress),
    quickLinks: groupOf(fieldsOf(answer.quickLinks), reader),
    recommendations: bySequence(answer.recommendations).map((item) =>
      groupOf(item, reader, { recommendation: plainText(item.id) })
    ),
    taskLists: bySequence(answer.taskLists).map((item) =>
      taskListOf(item, reader)
    ),
    widgets: bySequence(answer.widgets),
  };
};
export const entriesOf = (items: readonly Item[]) =>
  items.flatMap((item) => (isCategory(item) ? item.entries : [item]));
export const unseenIn = (items: readonly Item[]) =>
  entriesOf(items).filter((entry) => entry.isUnseen).length;
