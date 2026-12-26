import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { checkboxView } from "./embed-fields.js";
import type { DrawPart } from "./embed-layout.js";
import { perQuestion } from "./embed-list.js";
import { messagingValues, trackingValues } from "./embed-notes.js";
import {
  consentName,
  givenConsent,
  legalBasisBox,
  nameOf,
  privacyMode,
} from "./embed-parts.js";
import type { Part } from "./embed-parts.js";
import {
  block,
  controlOf,
  createShell,
  hiddenInput,
  plain,
  styleText,
} from "./embed-shell.js";
import type { FieldKit } from "./embed-shell.js";
import type { View, ViewChild } from "./forms-view.js";

const richText = (html: string, id?: string): View => ({
  ...block("RichText", { id }, []),
  html,
});

const startsBlock = /^\s*<(?:ol|p|ul)[\s/>]/iu;

interface Box {
  change: (isChecked: boolean) => void;
  /** The end of the ID, after that of the part. */
  id: string;
  isChecked: boolean;
  isRequired: boolean;
  label: string;
  leave: () => void;
  name: string;
  problem: string;
}
interface KeptConsent {
  chosen: Record<string, boolean>;
  isMainChosen: boolean;
  left: Set<string>;
}
const typesOf = ({ source }: Part) =>
  listOf(source.subscriptionCheckboxes).map((item) => {
    const { communicationTypeId, label, required } = fieldsOf(item);
    return {
      isRequired: required === true,
      label: textOf(label) ?? "",
      type: nameOf(communicationTypeId),
    };
  });
/** The questions with which a form asks for permission. */
export const createConsent = ({ host, shell }: FieldKit) => {
  const { notes, state, text } = host;
  const { idOf, problemOf } = shell;
  // The original does not pass the language and the texts on to these boxes.
  const bareShell = createShell({
    instanceId: host.instanceId,
    locale: "",
    text: () => "",
  });
  const boxOf = (part: Part, box: Box, isBare = false): View =>
    checkboxView(
      isBare ? bareShell : shell,
      {
        ...part,
        id: part.id + box.id,
        isRequired: box.isRequired,
        label: box.label,
        name: box.name,
        source: {},
      },
      {
        attributes: { value: isBare ? "" : String(box.isChecked) },
        isChecked: box.isChecked,
        on: {
          blur: box.leave,
          change: (event) => box.change(controlOf(event).checked),
        },
        problem: box.problem,
      }
    );
  /** A box whose answer HubSpot receives like that of a question. */
  const questionBox = (
    part: Part,
    box: Pick<Box, "id" | "isRequired" | "label" | "name">
  ): ViewChild => {
    const answer = state.answers.get(box.name);
    return (
      answer &&
      boxOf(part, {
        ...box,
        change: (isChecked) => state.set(box.name, isChecked, "visitor"),
        isChecked: answer.value === true,
        leave: () => state.blur(box.name),
        problem: problemOf(answer),
      })
    );
  };

  const dataPrivacy: DrawPart = (part) => {
    if (!state.isSettled) {
      return;
    }
    const { source } = part;
    const mode = privacyMode(source);
    const ending = {
      implicit: "-ic",
      interest: "-li",
      none: "",
      separate: "-sc",
    }[mode];
    const base = idOf(part) + ending;
    let rows = 0;
    let texts = 0;
    const row = (child: ViewChild): View => {
      const id = `${base}-r${rows}`;
      rows += 1;
      return block("Row", { id }, [child]);
    };
    const textRow = (name: string, kind: string): ViewChild => {
      const html = textOf(source[name]);
      if (!html) {
        return;
      }
      const id = `${base}-rt${texts}${kind}`;
      texts += 1;
      return row(richText(html, id));
    };
    const messages = () => textRow("communicationConsentText", "-cc");
    const policy = () => textRow("privacyPolicyText", "-pp");
    const processing = () => textRow("processingConsentText", "-pc");
    const boxes = () =>
      listOf(source.communicationConsentCheckboxes).map((item) => {
        const { communicationTypeId, label, required } = fieldsOf(item);
        const type = nameOf(communicationTypeId);
        return row(
          questionBox(part, {
            id: `${ending}-${type}-cc`,
            isRequired: required === true,
            label: textOf(label) ?? "",
            name: `LEGAL_CONSENT.subscription_type_${type}`,
          })
        );
      });
    const processingBox = () =>
      row(
        questionBox(part, {
          id: `${ending}-pc`,
          isRequired: true,
          label: textOf(source.processingConsentCheckboxLabel) ?? "",
          name: "LEGAL_CONSENT.processing",
        })
      );
    // The IDs count the rows, so the order of these calls is that of the page.
    const contents: Record<typeof mode, () => ViewChild[]> = {
      implicit: () => [messages(), ...boxes(), policy(), processing()],
      interest: () => [policy()],
      none: () => [],
      separate: () => [
        messages(),
        ...boxes(),
        processing(),
        processingBox(),
        policy(),
      ],
    };
    return block(
      "DataPrivacyField",
      { id: idOf(part), style: styleText(source.style) },
      contents[mode]()
    );
  };

  const kept = perQuestion((): KeptConsent => ({
    chosen: {},
    isMainChosen: false,
    left: new Set(),
  }));
  const wrapped = (part: Part, child: ViewChild): View =>
    block("CommunicationConsentField", { id: idOf(part) }, [
      block("Row", {}, [child]),
    ]);
  const subscriptions = (part: Part): ViewChild => {
    const { id, source } = part;
    const own = kept(id);
    const name = consentName(id);
    const types = typesOf(part);
    const answer = state.answers.get(name);
    const hasMain = source.topLevelCheckboxEnabled === true;
    const needed = types.filter(({ isRequired }) => isRequired);
    const problem = answer ? problemOf(answer) : "";
    const isDirty = answer?.isDirty === true;
    const note = () =>
      notes.note(
        messagingValues,
        Object.fromEntries(
          Object.entries(own.chosen).map(([type, isChosen]) => [
            `${id}:${type}`,
            isChosen,
          ])
        )
      );
    const chooseAll = (isChosen: boolean) => {
      own.chosen = Object.fromEntries(
        types.map(({ type }) => [type, isChosen])
      );
      own.isMainChosen = isChosen;
      state.set(name, isChosen, "visitor");
      note();
    };
    const choose = (type: string, isChosen: boolean) => {
      own.chosen = {
        ...Object.fromEntries(types.map((item) => [item.type, false])),
        ...own.chosen,
        [type]: isChosen,
      };
      const hasAny = Object.values(own.chosen).some(Boolean);
      const hasNeeded = needed.every((item) => own.chosen[item.type]);
      if (hasMain) {
        own.isMainChosen = hasAny || (needed.length === 0 && own.isMainChosen);
        state.set(
          name,
          needed.length > 0 ? hasNeeded : own.isMainChosen,
          "visitor"
        );
      } else {
        state.set(name, hasAny && hasNeeded, "visitor");
      }
      note();
    };
    const label = textOf(source.subscriptionCheckboxLabel);
    const isRequired = part.isRequired || needed.length > 0;
    return {
      children: [
        hasMain &&
          boxOf(
            part,
            {
              change: chooseAll,
              id: "-tlc",
              isChecked: own.isMainChosen,
              isRequired,
              label: textOf(source.text) ?? "",
              leave: () => state.blur(name),
              name,
              problem: own.isMainChosen && needed.length > 0 ? "" : problem,
            },
            true
          ),
        plain("CommunicationConsentField__subscription-list", [
          Boolean(label) &&
            plain("CommunicationConsentField__subscription-list-label", [
              richText(label ?? ""),
            ]),
          ...types.map((item) => ({
            ...plain("CommunicationConsentField__subscription-checkbox", [
              boxOf(
                part,
                {
                  change: (isChosen) => choose(item.type, isChosen),
                  id: `-${item.type}`,
                  isChecked: own.chosen[item.type] === true,
                  isRequired: item.isRequired,
                  label: item.label,
                  leave() {
                    own.left.add(item.type);
                    state.blur(name);
                  },
                  name: `EMAIL_CONSENT.${id}.subscription_type_${item.type}`,
                  problem:
                    item.isRequired &&
                    own.chosen[item.type] !== true &&
                    (isDirty || own.left.has(item.type))
                      ? text("FIELD_ERROR_REQUIRED_FIELD") ||
                        "Please complete this required field"
                      : "",
                },
                true
              ),
            ]),
            key: item.type,
          })),
        ]),
      ],
      key: "list",
      tag: "div",
    };
  };
  const emailConsent: DrawPart = (part) => {
    const { id, source } = part;
    const name = consentName(id);
    const answer = state.answers.get(name);
    const label = textOf(source.text) ?? "";
    switch (source.displayMode) {
      case "TEXT_ONLY": {
        return wrapped(part, richText(label));
      }
      case "CHECKBOX": {
        return wrapped(
          part,
          answer &&
            boxOf(
              part,
              {
                change(isChecked) {
                  state.set(name, isChecked, "visitor");
                  notes.note(messagingValues, { [id]: isChecked });
                },
                id: "-mc",
                isChecked: answer.value === true,
                isRequired: part.isRequired,
                label,
                leave: () => state.blur(name),
                name,
                problem: problemOf(answer),
              },
              true
            )
        );
      }
      case "CHECKBOX_LIST": {
        return wrapped(part, subscriptions(part));
      }
      case "HIDDEN": {
        return;
      }
      default: {
        return block("CommunicationConsentField", { id: idOf(part) }, []);
      }
    }
  };
  const emailTrackingConsent: DrawPart = (part) => {
    const { markNotApplicableWhenHidden, nodeId, text: label } = part.source;
    const node = nameOf(nodeId);
    if (!node) {
      return;
    }
    const chosen = notes.read(trackingValues, node);
    if (state.isHidden(part)) {
      if (markNotApplicableWhenHidden === true) {
        if (chosen !== "hidden") {
          notes.note(trackingValues, { [node]: "hidden" });
        }
      } else if (chosen !== undefined) {
        notes.drop(trackingValues, node);
      }
      return;
    }
    if (chosen !== true && chosen !== false) {
      notes.note(trackingValues, { [node]: false });
    }
    return wrapped(
      part,
      boxOf(
        part,
        {
          change: (isChecked) =>
            notes.note(trackingValues, { [node]: isChecked }),
          id: "-mc",
          isChecked: chosen === true,
          isRequired: false,
          label: textOf(label) ?? "",
          leave: host.redraw,
          name: "",
          problem: "",
        },
        true
      )
    );
  };
  const legalBasisForProcessing: DrawPart = (part) => {
    const [basis] = part.options;
    if (!basis?.value) {
      return;
    }
    const value = hiddenInput(basis.value, { name: part.name });
    const label: View = {
      ...block(
        "RichText",
        { id: idOf(part), style: styleText(part.source.style) },
        []
      ),
      html:
        part.label && !startsBlock.test(part.label)
          ? `<p>${part.label}</p>`
          : part.label,
      key: `${part.id}-text`,
    };
    if (basis.value !== givenConsent) {
      return [value, label];
    }
    const answer = state.answers.get(legalBasisBox);
    return [
      value,
      {
        children: [
          label,
          answer &&
            boxOf(part, {
              change: (isChecked) =>
                state.set(legalBasisBox, isChecked, "visitor"),
              id: "-lb-checkbox",
              isChecked: answer.value === true,
              isRequired: true,
              label: basis.label,
              leave: () => state.blur(legalBasisBox),
              name: legalBasisBox,
              problem: problemOf(answer),
            }),
        ],
        key: `${part.id}-basis`,
        tag: "div",
      },
    ];
  };
  return {
    dataPrivacy,
    emailConsent,
    emailTrackingConsent,
    legalBasisForProcessing,
  };
};
/** What the form tells HubSpot about its text on data privacy. */
export const legalOptionsOf = (part: Part | undefined): Fields | undefined => {
  if (!part) {
    return;
  }
  const { source } = part;
  return {
    communicationConsentCheckboxes: source.communicationConsentCheckboxes,
    communicationConsentText: source.communicationConsentText,
    id: source.id,
    isLegitimateInterest: source.isLegitimateInterest,
    legitimateInterestLegalBasis: source.legitimateInterestLegalBasis,
    legitimateInterestSubscriptionTypes:
      source.legitimateInterestSubscriptionTypes,
    privacyPolicyText: source.privacyPolicyText,
    processingConsentCheckboxLabel: source.processingConsentCheckboxLabel,
    processingConsentText: source.processingConsentText,
    processingConsentType: source.processingConsentType,
  };
};
