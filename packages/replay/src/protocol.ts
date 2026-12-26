/** Values that survive JSON.stringify without losing information. */
export type Json =
  | string
  | number
  | boolean
  | null
  | undefined
  | Json[]
  | { [key: string]: Json };

export const EventType = {
  Custom: 5,
  DomContentLoaded: 0,
  FullSnapshot: 2,
  IncrementalSnapshot: 3,
  Load: 1,
  Meta: 4,
  Plugin: 6,
} as const;

export const IncrementalSource = {
  AdoptedStyleSheet: 15,
  CanvasMutation: 9,
  CustomElement: 16,
  Drag: 12,
  Font: 10,
  Input: 5,
  Log: 11,
  MediaInteraction: 7,
  MouseInteraction: 2,
  MouseMove: 1,
  Mutation: 0,
  Scroll: 3,
  Selection: 14,
  StyleDeclaration: 13,
  StyleSheetRule: 8,
  TouchMove: 6,
  ViewportResize: 4,
} as const;

export const MouseInteraction = {
  Blur: 6,
  Click: 2,
  ContextMenu: 3,
  DblClick: 4,
  Focus: 5,
  MouseDown: 1,
  MouseUp: 0,
  TouchCancel: 10,
  TouchEnd: 9,
  TouchStart: 7,
} as const;
export type MouseInteractionName = keyof typeof MouseInteraction;

export const PointerKind = { Mouse: 0, Pen: 1, Touch: 2 } as const;

export const MediaAction = {
  Pause: 1,
  Play: 0,
  RateChange: 4,
  Seeked: 2,
  VolumeChange: 3,
} as const;

export const NodeKind = {
  Cdata: 4,
  Comment: 5,
  Document: 0,
  DocumentType: 1,
  Element: 2,
  Text: 3,
} as const;

export type AttributeValue = string | number | true | null;
export type Attributes = Record<string, AttributeValue>;
/** Changed properties with an optional priority. A removed property is false. */
export type StyleChanges = Record<string, string | [string, string] | false>;

interface Identified {
  id: number;
  /** The id of the owning document. Omitted for the top document. */
  rootId?: number;
  /** Set on direct children of a shadow root. */
  isShadow?: true;
}
export interface DocumentRecord extends Identified {
  type: typeof NodeKind.Document;
  childNodes: NodeRecord[];
  compatMode?: string;
}
export interface DoctypeRecord extends Identified {
  type: typeof NodeKind.DocumentType;
  name: string;
  publicId: string;
  systemId: string;
}
export interface ElementRecord extends Identified {
  type: typeof NodeKind.Element;
  tagName: string;
  attributes: Attributes;
  childNodes: NodeRecord[];
  isSVG?: true;
  needBlock?: true;
  isShadowHost?: true;
  isCustom?: true;
}
export interface TextRecord extends Identified {
  type: typeof NodeKind.Text;
  textContent: string;
  isStyle?: true;
}
export interface CdataRecord extends Identified {
  type: typeof NodeKind.Cdata;
  textContent: "";
}
export interface CommentRecord extends Identified {
  type: typeof NodeKind.Comment;
  textContent: string;
}
/** One serialized DOM node in the public rrweb v2 snapshot format. */
export type NodeRecord =
  | DocumentRecord
  | DoctypeRecord
  | ElementRecord
  | TextRecord
  | CdataRecord
  | CommentRecord;

export interface AddedNode {
  parentId: number;
  nextId: number | null;
  node: NodeRecord;
}
export interface RemovedNode {
  parentId: number;
  id: number;
  isShadow?: true;
}
export interface MutationData {
  source: typeof IncrementalSource.Mutation;
  texts: { id: number; value: string | null }[];
  /** With the early layout, `style` can also be a StyleChanges object. */
  attributes: { id: number; attributes: Attributes }[];
  removes: RemovedNode[];
  adds: AddedNode[];
  isAttachIframe?: true;
}
export interface PointerPosition {
  x: number;
  y: number;
  id: number;
  timeOffset: number;
}
export interface MoveData {
  source:
    | typeof IncrementalSource.MouseMove
    | typeof IncrementalSource.TouchMove
    | typeof IncrementalSource.Drag;
  positions: PointerPosition[];
}
export interface MouseInteractionData {
  source: typeof IncrementalSource.MouseInteraction;
  type: (typeof MouseInteraction)[MouseInteractionName];
  id: number;
  x?: number;
  y?: number;
  pointerType?: (typeof PointerKind)[keyof typeof PointerKind];
}
export interface ScrollData {
  source: typeof IncrementalSource.Scroll;
  id: number;
  x: number;
  y: number;
}
export interface ViewportData {
  source: typeof IncrementalSource.ViewportResize;
  width: number;
  height: number;
}
export interface InputData {
  source: typeof IncrementalSource.Input;
  id: number;
  text: string;
  isChecked: boolean;
  userTriggered?: boolean;
}
export interface MediaData {
  source: typeof IncrementalSource.MediaInteraction;
  type: (typeof MediaAction)[keyof typeof MediaAction];
  id: number;
  currentTime: number;
  volume: number;
  muted: boolean;
  loop: boolean;
  playbackRate: number;
}
export interface AddedRule {
  rule: string;
  index?: number | number[];
}
export interface StyleSheetRuleData {
  source: typeof IncrementalSource.StyleSheetRule;
  id?: number;
  styleId?: number;
  adds?: AddedRule[];
  removes?: { index: number | number[] }[];
  replace?: string;
  replaceSync?: string;
}
export interface StyleDeclarationData {
  source: typeof IncrementalSource.StyleDeclaration;
  id?: number;
  styleId?: number;
  index: number[];
  set?: { property: string; value: string | null; priority?: string };
  remove?: { property: string };
}
export interface AdoptedStyleSheetData {
  source: typeof IncrementalSource.AdoptedStyleSheet;
  id: number;
  styles?: { styleId: number; rules: AddedRule[] }[];
  styleIds: number[];
}
export interface CanvasData {
  source: typeof IncrementalSource.CanvasMutation;
  id: number;
  type: 0 | 1 | 2;
  commands: { property: string; args: Json[] }[];
  /** Size of the canvas on the page, when the picture has another size. */
  displayWidth?: number;
  displayHeight?: number;
}
export interface FontData {
  source: typeof IncrementalSource.Font;
  family: string;
  fontSource: string;
  buffer: boolean;
  descriptors?: FontFaceDescriptors;
}
export interface SelectionData {
  source: typeof IncrementalSource.Selection;
  ranges: {
    start: number;
    startOffset: number;
    end: number;
    endOffset: number;
  }[];
}
export interface CustomElementData {
  source: typeof IncrementalSource.CustomElement;
  define: { name: string };
}
export type IncrementalData =
  | MutationData
  | MoveData
  | MouseInteractionData
  | ScrollData
  | ViewportData
  | InputData
  | MediaData
  | StyleSheetRuleData
  | StyleDeclarationData
  | AdoptedStyleSheetData
  | CanvasData
  | FontData
  | SelectionData
  | CustomElementData;

export interface ReadyEvent {
  type: typeof EventType.DomContentLoaded | typeof EventType.Load;
  data: Record<string, never>;
}
export interface MetaEvent {
  type: typeof EventType.Meta;
  data: { href: string; width: number; height: number };
}
export interface FullSnapshotEvent {
  type: typeof EventType.FullSnapshot;
  data: {
    node: NodeRecord;
    initialOffset: { top: number; left: number };
  };
}
export interface IncrementalEvent {
  type: typeof EventType.IncrementalSnapshot;
  data: IncrementalData;
}
export interface CustomEventRecord {
  type: typeof EventType.Custom;
  data: { tag: string; payload: Json };
}
export interface PluginEvent {
  type: typeof EventType.Plugin;
  data: { plugin: string; payload: Json };
}
export type UntimedEvent =
  | ReadyEvent
  | MetaEvent
  | FullSnapshotEvent
  | IncrementalEvent
  | CustomEventRecord
  | PluginEvent;
/** One event in the public rrweb v2 stream. */
export type ReplayEvent = UntimedEvent & { timestamp: number };
