/** A setting in a container export. Every value is text with a type. */
export interface Parameter {
  key?: string | undefined;
  list?: readonly Parameter[] | undefined;
  map?: readonly Parameter[] | undefined;
  type?: string | undefined;
  value?: string | undefined;
}
export interface Condition {
  parameter?: readonly Parameter[] | undefined;
  type?: string | undefined;
}
export interface ExportedTag {
  blockingTriggerId?: readonly string[] | undefined;
  consentSettings?:
    | {
        consentStatus?: string | undefined;
        consentType?: Parameter | undefined;
      }
    | undefined;
  firingTriggerId?: readonly string[] | undefined;
  name?: string | undefined;
  parameter?: readonly Parameter[] | undefined;
  paused?: boolean | undefined;
  priority?: Parameter | undefined;
  scheduleEndMs?: string | undefined;
  scheduleStartMs?: string | undefined;
  setupTag?:
    | readonly {
        stopOnSetupFailure?: boolean | undefined;
        tagName?: string | undefined;
      }[]
    | undefined;
  tagFiringOption?: string | undefined;
  tagId?: string | undefined;
  teardownTag?:
    | readonly {
        stopTeardownOnFailure?: boolean | undefined;
        tagName?: string | undefined;
      }[]
    | undefined;
  type?: string | undefined;
}
export interface ExportedTrigger {
  autoEventFilter?: readonly Condition[] | undefined;
  checkValidation?: Parameter | undefined;
  customEventFilter?: readonly Condition[] | undefined;
  eventName?: Parameter | undefined;
  filter?: readonly Condition[] | undefined;
  interval?: Parameter | undefined;
  limit?: Parameter | undefined;
  name?: string | undefined;
  parameter?: readonly Parameter[] | undefined;
  triggerId?: string | undefined;
  type?: string | undefined;
  waitForTags?: Parameter | undefined;
  waitForTagsTimeout?: Parameter | undefined;
}
export interface ExportedVariable {
  formatValue?:
    | {
        caseConversionType?: string | undefined;
        convertFalseToValue?: Parameter | undefined;
        convertNullToValue?: Parameter | undefined;
        convertToBoolean?: boolean | undefined;
        convertToNumber?: string | undefined;
        convertTrueToValue?: Parameter | undefined;
        convertUndefinedToValue?: Parameter | undefined;
      }
    | undefined;
  name?: string | undefined;
  parameter?: readonly Parameter[] | undefined;
  type?: string | undefined;
}
/** The version of a container, as Tag Manager writes it to an export. */
export interface ContainerVersion {
  accountId?: string | undefined;
  builtInVariable?:
    | readonly { name?: string | undefined; type?: string | undefined }[]
    | undefined;
  container?:
    | { containerId?: string | undefined; publicId?: string | undefined }
    | undefined;
  containerId?: string | undefined;
  containerVersionId?: string | undefined;
  tag?: readonly ExportedTag[] | undefined;
  trigger?: readonly ExportedTrigger[] | undefined;
  variable?: readonly ExportedVariable[] | undefined;
}
/** The file that you get from Admin > Export Container. */
export interface ContainerExport {
  containerVersion: ContainerVersion;
}

export const versionOf = (
  container: ContainerExport | ContainerVersion
): ContainerVersion =>
  "containerVersion" in container ? container.containerVersion : container;

/** Exports write LINK_CLICK. The Tag Manager API writes linkClick. */
export const constantOf = (name: string | undefined) =>
  (name ?? "").replaceAll(/(?<=[a-z])(?=[A-Z])/gu, "_").toUpperCase();
