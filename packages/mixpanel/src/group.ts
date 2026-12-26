import type { Fields } from "@ownside/core/values";

import { encodeDates } from "./encoding.js";
import type { Callback } from "./options.js";
import { Profile } from "./profile.js";
import type { ProfileHost } from "./profile.js";

export type GroupId = string | number | boolean | null;
/** The profile of a group, such as a company. */
export class Group extends Profile {
  readonly id: GroupId;
  readonly key: string;
  protected readonly reserved = ["$group_key", "$group_id"];

  constructor(host: ProfileHost, key: string, id: GroupId) {
    super(host);
    this.key = key;
    this.id = id;
  }
  protected send(update: Fields, done?: Callback) {
    const { config } = this.host;
    const group = {
      ...update,
      $group_id: this.id,
      $group_key: this.key,
      $token: config.token,
    };
    return this.host.sendGroup(encodeDates(group), done);
  }
  /** Delete the group profile. */
  delete(done?: Callback) {
    if (this.host.consent.canTrack) {
      return this.send({ $delete: "" }, done);
    }
    done?.(0);
  }
  override toString() {
    return `${this.host.toString()}.group.${this.key}.${String(this.id)}`;
  }
}
