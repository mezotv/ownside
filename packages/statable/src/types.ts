export type EventProps = Record<string, string | number | boolean>;

/** Edit the properties of a page view, or return false to skip it. */
export type BeforeSend = (props: EventProps) => EventProps | false | undefined;

export interface StatableOptions {
  /** A function, or the name of a global function that is looked up for each page view. */
  beforeSend?: BeforeSend | string;
  /** Properties for every page view. */
  props?: EventProps;
  /** The positive whole number from the Statable dashboard. */
  siteId: number | string;
  /** The complete collector address. Defaults to Statable's own. */
  trackingApi?: string;
}
