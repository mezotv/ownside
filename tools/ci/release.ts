import { globSync, readFileSync } from "node:fs";

import { tegami } from "tegami";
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
