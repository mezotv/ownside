import { listOf } from "@ownside/core/values";

import { idOf } from "./data.js";
import { codeOf } from "./errors.js";
import type { Services } from "./services.js";

/** The service allows one open conversation, and there is one already. */
const alreadyOpen = "inbound_conversation_already_open";

/** Find the open conversation that made the service refuse a new one. */
export const openConversationOf = async (
  {
    data,
    session,
  }: Pick<Services, "data"> & { session: Pick<Services["session"], "read"> },
  feature: string,
  refused: Parameters<typeof codeOf>[0],
  view?: string
) => {
  if (data.features[feature] !== true || codeOf(refused) !== alreadyOpen) {
    return;
  }
  const answer = await session.read(
    "/open",
    view ? { initial_view: view } : {}
  );
  return (
    listOf(answer?.open_inbound_conversation_ids).map(idOf)[0] || undefined
  );
};
