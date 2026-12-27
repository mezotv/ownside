import { globSync, readFileSync } from "node:fs";

import { tegami } from "tegami";
import type { TegamiPlugin } from "tegami";
import { createCli } from "tegami/cli";
import { github } from "tegami/plugins/github";

const publicRepo = "inthhq/ownside";
const repo = process.env.GITHUB_REPOSITORY || publicRepo;
const publishing = repo === publicRepo;

const privatePackages = globSync("packages/*/package.json").flatMap((file) => {
  const manifest: { name: string; private?: boolean } = JSON.parse(
    readFileSync(file, "utf-8")
  );
  return manifest.private ? [manifest.name] : [];
});

/** The first announced release is 0.2.0. A minor bump of 0.0.1 would give 0.1.0. */
const announcedRelease: TegamiPlugin = {
  initDraft(draft) {
    for (const pkg of this.graph.getPackages()) {
      const packageDraft = draft.getOrInitPackage(pkg);
      const { bumpVersion: bumpNext } = packageDraft;
      packageDraft.bumpVersion = function bumpVersion(current) {
        return current.version === "0.0.1" && this.type === "minor"
          ? "0.2.0"
          : bumpNext.call(this, current);
      };
    }
  },
  name: "announced-release",
};

export const release = tegami({
  groups: {
    ownside: { npm: { distTag: "latest" }, syncBump: true, syncGitTag: true },
  },
  ignore: ["ownside-workspace", ...privatePackages],
  npm: {
    bumpDep: () => false,
    client: "pnpm",
    trustedPublish: { provider: "github", workflow: "release.yml" },
    updateLockFile: true,
  },
  packages: () => ({ group: "ownside" }),
  plugins: [
    announcedRelease,
    github({
      createTags: publishing,
      release: publishing,
      repo,
      versionPr: publishing
        ? false
        : { base: "main", branch: "tegami/version-packages" },
    }),
  ],
});

if (import.meta.main) {
  if (process.argv[2] === "status") {
    const { status } = await release.getPublishStatus();
    console.log(status);
  } else {
    await createCli(release).parseAsync();
  }
}
