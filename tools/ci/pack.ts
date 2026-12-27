import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import paths from "node:path";

import ownside from "../../packages/ownside/package.json" with { type: "json" };

/** The shared event handler is no vendor, so it has a reference page instead. */
const vendors = Object.keys(ownside.dependencies).filter(
  (name) => name !== "@ownside/events"
);

interface PackedManifest {
  name: string;
  version: string;
  private?: boolean;
  publishConfig: { access: string };
  repository: { url: string; directory: string };
  dependencies?: Record<string, string>;
}

const checkArchive = (file: string) => {
  const files = new Set(
    execFileSync("tar", ["-tzf", file], { encoding: "utf-8" }).split("\n")
  );
  const manifest: PackedManifest = JSON.parse(
    execFileSync("tar", ["-xOf", file, "package/package.json"], {
      encoding: "utf-8",
    })
  );
  const { name, version, repository } = manifest;
  assert.equal(version, ownside.version, name);
  assert.equal(manifest.publishConfig.access, "public", name);
  assert.equal(
    repository.url,
    "git+https://github.com/inthhq/ownside.git",
    name
  );
  assert.equal(
    repository.directory,
    `packages/${name.replace("@ownside/", "")}`,
    name
  );
  assert.ok(!manifest.private, name);
  for (const path of ["LICENSE", "README.md", "CHANGELOG.md"]) {
    assert.ok(files.has(`package/${path}`), `${name} is missing ${path}`);
  }
  assert.ok(
    [...files].some((path) => path.endsWith(".d.ts")),
    name
  );
  assert.ok(
    [...files].some((path) => path.endsWith(".js")),
    name
  );
  if (name === "ownside") {
    for (const page of [
      "AGENTS.md",
      "docs/index.md",
      "docs/frameworks/nuxt/quickstart.md",
      ...Object.values(ownside.exports).flatMap((entry) => [
        entry.import.slice(2),
        entry.types.slice(2),
      ]),
      "dist/nuxt/runtime.js",
      "dist/nuxt/runtime.d.ts",
      "docs/guides/quickstart.md",
      "docs/reference/events.md",
      ...vendors.map(
        (vendor) => `docs/integrations/${vendor.slice("@ownside/".length)}.md`
      ),
    ]) {
      assert.ok(files.has(`package/${page}`), `Missing ${page} in ownside`);
    }
  }
  return manifest;
};

const directory = mkdtempSync(paths.join(tmpdir(), "ownside-pack-"));
try {
  execFileSync(
    "pnpm",
    [
      "--filter-prod",
      "ownside...",
      "-r",
      "pack",
      "--pack-destination",
      directory,
    ],
    {
      env: { ...process.env, pnpm_config_ignore_scripts: "true" },
      stdio: ["ignore", "ignore", "inherit"],
    }
  );
  const archives = readdirSync(directory).filter((file) =>
    file.endsWith(".tgz")
  );
  const manifests = archives.map((file) =>
    checkArchive(paths.join(directory, file))
  );
  const names = new Set(manifests.map((pkg) => pkg.name));
  for (const { name, dependencies } of manifests) {
    for (const [dependency, range] of Object.entries(dependencies ?? {})) {
      assert.ok(
        names.has(dependency),
        `${name} depends on missing ${dependency}`
      );
      assert.equal(range, `^${ownside.version}`, `${name} → ${dependency}`);
    }
  }
  assert.ok(names.has("ownside"));
  for (const name of Object.keys(ownside.dependencies)) {
    assert.ok(names.has(name), name);
  }
  console.log(`Checked ${names.size} public packages at ${ownside.version}.`);
} finally {
  rmSync(directory, { force: true, recursive: true });
}
