import type { Fields } from "@ownside/core/values";

/** A file that an agent received, as Zendesk stores it. */
export interface ZendeskFile {
  mimeType: string;
  name: string;
  url: string;
}

type Done = (error?: Error | null) => void;
export type ZendeskChatEvent =
  | "agent_update"
  | "chat"
  | "connection_update"
  | "error";

/**
 * The part of Zendesk's Chat Web SDK that a handover needs. A page loads the SDK itself and
 * passes `window.zChat`.
 */
export interface ZendeskChat {
  addTags: (tags: string[], done?: Done) => void;
  endChat: (options: { clear_dept_id_on_chat_ended: boolean }) => void;
  getAccountStatus?: (() => string) | undefined;
  getDepartment?: (id: number) => { status?: string | undefined } | undefined;
  init: (options: {
    account_key: string;
    authentication?:
      | { jwt_fn: (done: (token: string) => void) => void }
      | undefined;
    override_proxy?: string | undefined;
  }) => void;
  isChatting?: (() => boolean) | undefined;
  on: (event: ZendeskChatEvent, handler: (data: never) => void) => void;
  removeTags: (tags: string[], done?: Done) => void;
  sendChatMsg: (text: string, done?: Done) => void;
  sendFile: (
    file: File,
    done: (error?: Error | null, data?: Fields) => void
  ) => void;
  sendTyping: (active: boolean) => void;
  setVisitorDefaultDepartment: (id: number, done?: Done) => void;
  setVisitorInfo: (visitor: Fields, done?: Done) => void;
  un: (event: ZendeskChatEvent, handler: (data: never) => void) => void;
}
