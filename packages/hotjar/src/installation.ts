import { request } from "@ownside/core/request";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";

import { plainText } from "./http.js";
import { showNotice } from "./notification.js";
import type { Site } from "./settings.js";

const verifyKey = "hjVerifyInstall";

export interface InstallationOptions {
  api: string;
  /** Site IDs of the other Hotjar tags on the page. */
  others: readonly number[];
  site: Site;
  version: number;
}

/** Answer the check that starts from the Hotjar dashboard with ?hjVerifyInstall. */
export const checkInstallation = (
  signal: AbortSignal,
  { api, others, site, version }: InstallationOptions
) => {
  const parameters = new URLSearchParams(location.search);
  const expected =
    parameters.get(verifyKey) || readStorage("sessionStorage", verifyKey);
  const check = parameters.get("hjVerifyUUID");
  const post = async (url: string, body: Fields, headers = plainText) => {
    await request({ body: JSON.stringify(body), headers, signal, url });
  };

  if (!site.verified) {
    void post(
      `${api}/client/sites/${site.siteId}/verify-installation/auto`,
      {}
    );
  }
  if (!expected) {
    return;
  }
  writeStorage("sessionStorage", verifyKey, expected);
  const report = (status: string, detail?: Fields) => {
    if (check) {
      const direct = site.features.has("tcvs_v2");
      const base = direct
        ? "https://tcvsapi.contentsquare.com/v1/verification"
        : `${api}/tcvs/verification`;
      void post(
        `${base}/${encodeURIComponent(check)}/result`,
        { ...(detail && { error_detail: detail }), status },
        direct
          ? { "Content-Type": "application/json; charset=UTF-8" }
          : plainText
      );
    }
  };
  const matches = Math.trunc(Number(expected)) === site.siteId;
  const rejectCode = () => {
    showNotice(signal, {
      message:
        "This page has the Hotjar code of another site. Install the code that Hotjar provides for this site.",
      status: "bad",
      title: "Hotjar installation invalid",
    });
    report("wrong_code", { actual: String(site.siteId), expected });
  };

  if (others.length > 0) {
    const codes = [...new Set([...others, site.siteId])];
    const count = others.length + 1;
    const viaTagManager = "dataLayer" in window;
    const title =
      codes.length > 1
        ? "Multiple different Hotjar scripts detected"
        : "Multiple Hotjar scripts detected";
    if (codes.length === 1 && !viaTagManager && matches) {
      report("warning", { expected, reason: "multiple scripts" });
      showNotice(signal, {
        message: `This page has ${count} Hotjar scripts. Data collection still works, but remove the extra ones.`,
        status: "warning",
        title,
      });
    } else if (codes.length === 1 && !viaTagManager) {
      rejectCode();
    } else {
      report("multiple_codes", {
        actual: codes,
        expected,
        gtm: codes.length === 1,
      });
      showNotice(signal, {
        message: `This page has ${count} Hotjar scripts. Remove the extra ones, because they cause errors.`,
        status: "bad",
        title,
      });
    }
  } else if (matches) {
    void post(
      `${api}/client/sites/${site.siteId}/verify-installation?sv=${version}`,
      {}
    );
    showNotice(signal, {
      message:
        "This page has the right Hotjar code. Keep browsing in this window to check other pages.",
      status: "good",
      title: "Hotjar installation verified",
    });
    report("ok");
  } else {
    rejectCode();
  }
};
