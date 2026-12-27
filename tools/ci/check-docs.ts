import { strict as assert } from "node:assert";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import ownside from "../../packages/ownside/package.json" with { type: "json" };

const site = "build/site";
const bundle = "packages/ownside";
const read = (file: string) => readFileSync(file, "utf-8");
const pages = globSync("**/*.mdx", { cwd: "docs" }).toSorted();
const index = read(`${bundle}/AGENTS.md`);
const topics = read(`${site}/docs/llms.txt`);
const sitemap = read(`${site}/sitemap.xml`);
const search = read(`${site}/docs/search-index.json`);
const context = read(`${site}/llms-full.txt`);
const catalog = read("docs/integrations.mdx");

// The shared event handler is no vendor, so it has a reference page instead.
const vendors = Object.keys(ownside.dependencies).filter(
  (name) => name !== "@ownside/events"
);
for (const name of vendors) {
  const slug = name.slice("@ownside/".length);
  const route = `integrations/${slug}`;
  assert.ok(pages.includes(`${route}.mdx`), `Missing page for ${name}`);
  assert.ok(
    catalog.includes(`](/docs/${route})`),
    `Missing catalog link for ${name}`
  );
  assert.ok(
    read(`${site}/docs/${route}.md`).includes(`# ${name}`),
    `Missing README for ${name}`
  );
}

for (const page of pages) {
  const file = `docs/${page.replace(/\.mdx$/u, ".md")}`;
  const url = `/${file.replace(/(?:\/index)?\.md$/u, "")}`;
  const online = read(`${site}/${file}`);
  assert.ok(
    context.includes(`https://ownside.dev${url}`),
    `Missing full context: ${page}`
  );
  assert.ok(!online.includes("<include src="), page);
  assert.ok(index.includes(`](./${file})`), `Missing offline topic: ${page}`);
  assert.ok(topics.includes(`](/${file})`), `Missing online topic: ${page}`);
  assert.ok(
    sitemap.includes(`<loc>https://ownside.dev${url}</loc>`),
    `Missing canonical URL: ${page}`
  );
  assert.ok(search.includes(`"${url}"`), `Missing search result: ${page}`);
  const local = `${bundle}/${file}`;
  const content = read(local).replaceAll(
    /\]\((?:https:\/\/ownside\.dev)?(?<route>\/docs(?:\/[\w-]+)*)(?<hash>#[^)]+)?\)/gu,
    (match, route: string, hash = "") => {
      const direct = `${bundle}${route}.md`;
      const target = existsSync(direct) ? direct : `${bundle}${route}/index.md`;
      assert.ok(existsSync(target), `${file} links to ${route}`);
      return `](${path.relative(path.dirname(local), target)}${hash})`;
    }
  );
  writeFileSync(local, content);
}

console.log(
  `Verified ${pages.length} Ownside guides in the website and package outputs.`
);
