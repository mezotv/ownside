import type { NodeRecord, SheetRecord } from "./tree.js";

/** Milliseconds since the recording clock started, and since 1970. */
export interface Moment {
  time: number;
  timestamp: number;
}

export type Tag = Moment & {
  name: string;
  offset_x?: number;
  offset_y?: number;
  page_x?: number;
  page_y?: number;
  selector?: string;
};
export type KeyPress = Moment & {
  selector: string;
  suppression: "full" | "none";
  text: string;
};
export interface RuleChange {
  id?: number | undefined;
  index?: number | undefined;
  isOnDocument?: boolean;
  nodeId?: number | undefined;
  parentSelector: string | null;
  rule?: string;
}
export type Mutation = Moment & {
  /** Removed nodes. */
  a?: NodeRecord[];
  /** Added and moved nodes. */
  b?: NodeRecord[];
  /** Changed attributes. */
  c?: NodeRecord[];
  /** Changed text. */
  d?: NodeRecord[];
};
export interface StackLine {
  columnNumber?: number;
  fileName?: string;
  functionName?: string;
  lineNumber?: number;
  source: string;
}
export interface SizeReport {
  size: string;
  source: "flush" | "page_visit";
  timestamp: number;
}

/** Events that a frame holds once. A later value replaces the earlier one. */
export interface SingleEvents {
  autotag_recording: Tag[];
  clipboard: Moment & { action: string };
  identify_user: Moment & {
    attributes: object;
    hj_id: string;
    user_id: string | null | undefined;
  };
  input_choice_change: Moment & { selector: string; value: boolean };
  key_press: KeyPress[];
  recording_helo: () => object;
  report_content: {
    content_submitted: boolean;
    page_content_url_md5: string;
    page_content_uuid: string;
    web_resource_infos: {
      content_type: number;
      url: string;
      url_hash: string;
    }[];
  };
  scroll_reach: Partial<Moment> & { max_bottom: number };
  select_change: Moment & { selector: string; value: string | string[] };
  tag_recording: Tag[];
}

/** Events that a frame collects in a list. */
export interface ListedEvents {
  adopted_style_sheets: Moment & {
    nodeId?: number | undefined;
    parentSelector?: string | null;
    sheets: SheetRecord[];
  };
  content_size_too_large: SizeReport;
  deleted_rule: Moment & { rules: RuleChange[] };
  error: Moment & {
    filename: string;
    lineno: number | null;
    text: string;
    trace: StackLine[] | null;
  };
  inserted_rule: Moment & { rules: RuleChange[] };
  mouse_click: Moment & {
    full_selector?: string;
    offset_x: number;
    offset_y: number;
    page_x?: number;
    page_y?: number;
    selector: string;
    text?: string | null;
  };
  mouse_move: Moment & { x: number; y: number };
  mutation: Mutation;
  page_visibility: Moment & { page_visible: boolean };
  relative_mouse_move: Moment & {
    offset_x: number;
    offset_y: number;
    selector: string;
  };
  scroll: Moment & { elem: string; x: number; y: number };
  viewport_resize: Moment & { h: number; w: number };
}

/** These events show that somebody is using the page. */
export const visitorEvents: ReadonlySet<string> = new Set<
  keyof ListedEvents | keyof SingleEvents
>([
  "mouse_click",
  "mouse_move",
  "scroll",
  "viewport_resize",
  "key_press",
  "select_change",
  "input_choice_change",
  "clipboard",
]);

/** Measure time from the start of the page. */
export const createClock = () => {
  const started = Date.now();
  return (): Moment => {
    const timestamp = Date.now();
    return { time: timestamp - started, timestamp };
  };
};
export type Clock = ReturnType<typeof createClock>;
