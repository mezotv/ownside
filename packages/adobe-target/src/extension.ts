import type { Fields } from "@ownside/core/values";

import type { SdkEvent } from "./event.js";
import type { Options } from "./options.js";
import type { EdgeRequest } from "./requests.js";
import type { EdgeResponse } from "./response.js";
import type { Rule } from "./schema.js";

type Pending<Result> = Result | Promise<Result>;
/** Members that a response contributes to the result of a command. */
export type Contribution = Options | null | undefined;
export type Responder = (response: EdgeResponse) => Pending<Contribution>;
export type Undo = () => Promise<void> | void;

/** How a command wants its personalization handled. */
export interface PersonalizationOptions extends Options {
  decisionContext?: Fields;
  decisionScopes?: string[];
  defaultPersonalizationEnabled?: boolean;
  includeRenderedPropositions?: boolean;
  sendDisplayEvent?: boolean;
  surfaces?: string[];
}
export interface MediaSession {
  getPlayerDetails?: PlayerDetails | undefined;
  legacy: boolean;
  playerId?: string | undefined;
}
export type PlayerDetails = (player: { playerId: string }) => {
  playhead?: number;
  qoeDataDetails?: Fields | null;
};

export interface EventDraft {
  advertising?: { handleAdvertisingData?: string } | undefined;
  decisionScopes?: string[] | undefined;
  event: SdkEvent;
  media?: MediaSession | undefined;
  onFailure: (undo: Undo) => void;
  onResponse: (responder: Responder) => void;
  personalization?: PersonalizationOptions | undefined;
  renderDecisions?: boolean | undefined;
}
export interface RequestDraft {
  onFailure: (undo: Undo) => void;
  onResponse: (responder: Responder) => void;
  request: EdgeRequest;
}
export interface ClickDraft {
  element: Element;
  event: SdkEvent;
}
export interface Decision {
  event?: SdkEvent | undefined;
  personalization?: PersonalizationOptions | undefined;
  propositions: Fields[];
  renderDecisions: boolean;
}

/** Moments at which a feature can take part in the work of others. */
export interface Hooks {
  click?: (draft: ClickDraft) => void;
  decision?: (decision: Decision) => void;
  event?: (draft: EventDraft) => Pending<void>;
  failure?: Undo;
  request?: (draft: RequestDraft) => Pending<void>;
  response?: Responder;
  start?: () => Pending<void>;
}
export interface Command {
  documentation?: string;
  rule?: Rule;
  run: (options: Options) => Pending<Contribution>;
}
/** One feature of the SDK. The name appears in error messages. */
export interface Extension {
  commands?: Record<string, Command>;
  hooks?: Hooks;
  name: string;
}
