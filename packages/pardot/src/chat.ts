import { buildAddress, report } from "./page.js";

/** Account and campaign IDs for the Olark and Wistia reports. */
export interface Identity {
  account: number | string;
  campaign: number | string;
}

/** The account of a report, and whether the visitor has opted out since it started. */
export interface Reporter extends Identity {
  isRefused: () => boolean;
}

interface VisitorDetails {
  emailAddress?: string;
  fullName?: string;
}
type Command = (
  name: string,
  value?: ((details: VisitorDetails) => void) | { body: string }
) => void;
interface Host extends Window {
  olark?: Command & { _?: { conversationId?: string } };
}

/** Report Olark chats to Pardot. */
export const watchOlark = (
  { account, campaign, isRefused }: Reporter,
  hostname: string,
  signal: AbortSignal
) => {
  const host: Host = window;
  const { olark } = host;
  if (!olark) {
    return;
  }
  const send = (fields: Record<string, string | undefined> = {}) => {
    if (!signal.aborted && !isRefused()) {
      const address = buildAddress(`https://${hostname}/olark/analytics`, {
        account_id: account,
        campaign_id: campaign,
        // Pardot's own script cannot read the visitor here and sends no value.
        visitor_id: "",
        ...fields,
      });
      report(address, signal);
    }
  };
  olark("api.chat.onBeginConversation", () => {
    olark("api.visitor.getDetails", ({ emailAddress, fullName }) => {
      send({
        conversation_id: olark._?.conversationId,
        email: emailAddress || undefined,
        name: (emailAddress && fullName) || undefined,
      });
    });
  });
  send();
};
