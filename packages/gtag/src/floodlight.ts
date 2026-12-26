import { canMeasure } from "./ad-settings.js";
import { heldWork } from "./consent-changes.js";
import type { Context, Destination } from "./context.js";
import { webSafe } from "./encoding.js";
import type { Query } from "./encoding.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import {
  activityUrl,
  describeActivity,
  parseActivity,
} from "./floodlight-activity.js";
import type { ActivityFields } from "./floodlight-activity.js";
import type { AdvertisingSettings } from "./settings.js";
import type { Hit } from "./transport.js";
import { userEncoder } from "./user-encoder.js";
import { knownUser } from "./user-match.js";
import { rememberVisit, reportVisit } from "./visit-request.js";

const activities = "https://ad.doubleclick.net/activity";
const backup = "https://www.google.com/gmp/conversion";
const cookieless = "https://ade.googlesyndication.com/ddm/activity/";

/** The formats of an activity: with fetch, as an image and at the backup address. */
const plainFormats = ["6", "5", "7"] as const;
const scriptFormats = ["3", "11", "4"] as const;

/** A Floodlight configuration of Campaign Manager 360 or Display & Video 360. */
export const floodlight = (
  context: Context,
  { account, userData }: AdvertisingSettings & { account: string }
): Destination => {
  const { transport } = context;
  const source = account.replace(/^DC-/u, "");
  const held = heldWork(context);
  const users = userEncoder(context);
  let latest: TagEvent | undefined;

  const activity = (
    fields: ActivityFields,
    scripts: boolean,
    done?: () => void
  ) => {
    if (!canMeasure(context)) {
      transport.send(
        { image: true, url: `${cookieless}${activityUrl(fields, "8")}` },
        done
      );
      return;
    }
    const random = `${Math.floor(Date.now() / 1000)}_${webSafe(crypto.getRandomValues(new Uint8Array(25)))}`;
    const [first, second, third] = scripts ? scriptFormats : plainFormats;
    const address = (host: string, format: string) =>
      `${host};${activityUrl(fields, format, { dc_random: random })}`;
    const hit: Hit = {
      fallback: {
        fallback: { url: address(backup, third) },
        image: true,
        url: address(activities, second),
      },
      url: address(activities, first),
    };
    transport.send(hit, done);
    if (scripts) {
      transport.frame(
        `https://${source}.fls.doubleclick.net/activityi;${activityUrl(
          fields,
          "2",
          { _dc_test: "1", dc_random: random }
        )}`
      );
    }
  };

  /** Send one activity now, and once more when the visitor allows measurement. */
  const count = (event: TagEvent, target: string, done: () => void) => {
    const parsed = parseActivity(target);
    if (!parsed) {
      done();
      return;
    }
    const wantsScripts = valueOf(event, "allow_custom_scripts") === true;
    const send = (
      { known, match }: { known?: ActivityFields; match?: Query },
      settled?: () => void
    ): ActivityFields => {
      const scripts = wantsScripts && canMeasure(context);
      const auid = rememberVisit(context, event);
      const fields = describeActivity(context, event, {
        activity: parsed,
        known,
        match,
        scripts,
        source,
        ...(auid && { auid }),
      });
      activity(fields, scripts, settled);
      return fields;
    };
    const identified = (receive: (match: Query) => void) =>
      users.encode(userData && knownUser(context, event, userData), receive);
    if (canMeasure(context)) {
      identified((match) => {
        send({ match }, done);
      });
      return;
    }
    const known = send({}, done);
    held.hold(() => {
      identified((match) => {
        send({ known, match });
      });
      return true;
    });
  };

  const configure = (event: TagEvent) => {
    const measured = canMeasure(context);
    const landed = reportVisit(context, event, { account, platform: "fe" });
    if (!measured && event.name === "gtag.config") {
      held.hold(() => {
        reportVisit(context, event, {
          account,
          granted: true,
          landed,
          platform: "fe",
        });
        return true;
      });
    }
  };

  return {
    flush() {
      // Every activity leaves at once.
    },
    handle(event, done) {
      latest = event;
      if (event.name === "gtag.config") {
        if (event.targets.includes(account)) {
          configure(event);
        }
        done();
        return;
      }
      // A group chooses the account and none of its activities.
      const targets = [
        ...new Set(
          event.targets.map((target) =>
            target.startsWith(`${account}/`) ? target : account
          )
        ),
      ];
      let open = targets.length;
      const settle = () => {
        open -= 1;
        if (open === 0) {
          done();
        }
      };
      if (targets.includes(account)) {
        configure(event);
      }
      for (const target of targets) {
        count(event, target, settle);
      }
    },
    leave: users.leave,
    read(name) {
      return latest && valueOf(latest, name);
    },
    restore() {
      // The page view of a restored page is behind a switch of Google.
    },
  };
};
