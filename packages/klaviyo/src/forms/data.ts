import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import { isMobile } from "./device.js";

/** Version IDs are numbers in the reply, and some requests need them as text. */
export type VersionId = number | string;

export interface Action {
  data: Fields;
  id: string;
  listId: string | undefined;
  type: string;
  viewId: string | undefined;
}
export interface Block {
  action: Action | undefined;
  /** Where the visitor must be to see the block. */
  conditions: Value;
  data: Fields;
  id: string;
  styling: Fields;
  type: string;
}
export interface Column {
  position: number;
  /** Blocks that share a row stand beside each other. */
  rows: Block[][];
  styling: Fields;
}
export interface View {
  columns: Column[];
  id: string;
  metaFields: Value;
  name: string;
  /** The step that this one can replace. */
  parentId: string | undefined;
}
export interface TeaserData {
  data: Fields;
  direction: string;
  id: string;
  order: string;
  type: string;
}
export interface DynamicButton {
  data: Fields;
  id: string;
  type: string;
}
export type FormType = "BANNER" | "EMBED" | "FLYOUT" | "FULLSCREEN" | "POPUP";
export interface Form {
  allocation: number;
  branding: boolean;
  data: Fields;
  /** Where a banner stands. It can leave the screen with the page. */
  banner: { isFixed: boolean; isTop: boolean };
  direction: string;
  id: string;
  /** The kind of event whose properties the texts can show. */
  metricId: string | undefined;
  /** The form of a product that is sold out. */
  isBackInStock: boolean;
  /** Whether this is a draft that only its author sees. It does not count as a view. */
  isPreview: boolean;
  /** Buttons that the form adds to the page. */
  buttons: DynamicButton[];
  /** Which view a game replaces, by the block of the game. */
  replaces: ReadonlyMap<string, readonly string[]>;
  /** Steps that a game can show in place of the last one. */
  outcomes: View[];
  priority: number;
  styling: Fields;
  teasers: TeaserData[];
  triggers: Fields;
  type: FormType;
  versionId: VersionId;
  views: View[];
}
export interface QueueSettings {
  delay: number;
  enabled: boolean;
  perSession: boolean;
}

const rename = (name: string) =>
  /^[\dA-Z_]+$/u.test(name)
    ? name
    : name.replaceAll(/_+(?<letter>[\da-z])/gu, (_match, letter: string) =>
        letter.toUpperCase()
      );

/** Klaviyo sends snake case. Rule names in capitals stay as they are. */
export const camelize = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(camelize);
  }
  return isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([name, item]) => [
          rename(name),
          camelize(item),
        ])
      )
    : value;
};

const byPosition = (list: Value) =>
  listOf(list)
    .map(fieldsOf)
    .toSorted(
      (one, other) =>
        (numberOf(one.position) ?? 0) - (numberOf(other.position) ?? 0)
    );
export const idOf = (value: Value) =>
  isNumber(value) || isText(value) ? String(value) : "";

const readAction = (value: Value): Action | undefined => {
  const action = fieldsOf(value);
  const type = textOf(action.actionType);
  return type
    ? {
        data: fieldsOf(action.data),
        id: idOf(action.actionId),
        listId: idOf(action.listId) || undefined,
        type,
        viewId: idOf(action.viewId) || undefined,
      }
    : undefined;
};

const readBlock = (value: Value): Block => {
  const block = fieldsOf(value);
  const data = fieldsOf(block.data);
  return {
    action: readAction(block.action),
    conditions: block.displayConditions,
    data,
    id: idOf(block.componentId),
    styling: fieldsOf(data.styling),
    type: textOf(block.componentType) ?? "",
  };
};

const readView = (value: Value): View => {
  const view = fieldsOf(value);
  return {
    columns: byPosition(view.columns).map((column) => ({
      position: numberOf(column.position) ?? 0,
      rows: byPosition(column.rows).map((row) =>
        listOf(row.components).map(readBlock)
      ),
      styling: fieldsOf(fieldsOf(column.data).styling),
    })),
    id: idOf(view.viewId),
    metaFields: view.metaFields ?? fieldsOf(view.data).metaFields,
    name: textOf(view.name) ?? "",
    parentId: idOf(view.parentViewId) || undefined,
  };
};

export const formTypes = [
  "BANNER",
  "EMBED",
  "FLYOUT",
  "FULLSCREEN",
  "POPUP",
] as const;

/** One block can replace several views. */
const readReplacements = (value: Value) => {
  const replaced = new Map<string, string[]>();
  for (const { componentId, viewId } of listOf(value).map(fieldsOf)) {
    const block = idOf(componentId);
    replaced.set(block, [...(replaced.get(block) ?? []), idOf(viewId)]);
  }
  return replaced;
};

const readForm = (value: Value, random: number): Form | undefined => {
  const form = fieldsOf(value);
  const versions = listOf(form.liveFormVersions).map(fieldsOf);
  let sum = 0;
  const version =
    versions.find((item) => {
      sum += numberOf(item.allocation) ?? 1;
      return random < sum;
    }) ?? versions.at(-1);
  const type = formTypes.find((name) => name === version?.formType);
  const versionId = version?.formVersionId;
  if (!version || !type || !(isNumber(versionId) || isText(versionId))) {
    return;
  }
  const data = fieldsOf(version.data);
  const banner = fieldsOf(data.bannerOptions);
  const views = byPosition(version.views).map(readView);
  return {
    allocation: numberOf(version.allocation) ?? 1,
    banner: {
      // Klaviyo calls it a scrolling banner when it stays on the screen.
      isFixed: Boolean(banner.scrollWithPage),
      isTop:
        (isMobile()
          ? banner.mobileBannerPosition
          : banner.desktopBannerPosition) === "TOP_BANNER_POSITION",
    },
    branding:
      (type === "POPUP"
        ? form.showKlaviyoBranding
        : ["FLYOUT", "FULLSCREEN"].includes(type) &&
          form.showKlaviyoBrandingFullpageAndFlyoutForms) === true,
    buttons: listOf(version.dynamicButtons)
      .map(fieldsOf)
      .map((button) => ({
        data: fieldsOf(button.data),
        id: idOf(button.dynamicButtonId),
        type: textOf(button.type) ?? "",
      })),
    data,
    direction: textOf(version.formTypeDirection) ?? "BOTTOM_RIGHT",
    id: idOf(form.formId),
    isBackInStock: listOf(version.formSpecialties).includes("BACK_IN_STOCK"),
    isPreview: false,
    metricId: textOf(form.flowTriggerEventId) || undefined,
    outcomes: views.filter(({ parentId }) => parentId),
    priority:
      numberOf(form.messagePriority) ?? numberOf(version.messagePriority) ?? 50,
    replaces: readReplacements(version.formEntityFormViewDependencies),
    styling: fieldsOf(data.styling),
    teasers: listOf(version.teasers).map((item) => {
      const teaser = fieldsOf(item);
      return {
        data: fieldsOf(teaser.data),
        direction: textOf(teaser.direction) ?? "BOTTOM_LEFT",
        id: idOf(teaser.teaserId),
        order: textOf(teaser.displayOrder) ?? "",
        type: textOf(teaser.type) ?? "RECTANGLE",
      };
    }),
    triggers: fieldsOf(listOf(version.triggerGroups)[0]),
    type,
    versionId,
    views: views.filter(({ parentId }) => !parentId),
  };
};

/** A visitor who saw a version before keeps it. Others get one by its share. */
export const readForms = (reply: Fields, seen: Fields) => {
  const settings = fieldsOf(reply.formSettings);
  const queue: QueueSettings = {
    delay: numberOf(settings.timeDelayMilliseconds) ?? 0,
    enabled: settings.enabled === true,
    perSession: settings.perSession === true,
  };
  const forms = listOf(reply.fullForms)
    .map(fieldsOf)
    .map((form) => {
      const earlier = seen[idOf(form.formId)];
      const versions = listOf(form.liveFormVersions);
      const known = versions.filter(
        (item) =>
          earlier !== undefined &&
          idOf(fieldsOf(item).formVersionId) === idOf(earlier)
      );
      return readForm(
        { ...form, liveFormVersions: known.length > 0 ? known : versions },
        Math.random()
      );
    })
    .filter(isPresent);
  return { forms, queue };
};

/** The step that thanks the visitor. A form with one step has none. */
export const successView = (form: Form) =>
  form.views.length > 1 ? form.views.at(-1) : undefined;
