# Ownside documentation

Ownside follows the Leadtype source layout used by c15t and the Inth SDK. The public repository holds the MDX, navigation and examples. A website can read a pinned snapshot without access to the development repository. The website owns the layout, HTML rendering, search interface and deployment.

## Edit and verify

Use Node 24 and the pnpm version in the root manifest. From the repository root run

```sh
pnpm install --frozen-lockfile
pnpm run docs:check
```

Edit the getting started pages in `docs/guides` and the landing page in `docs/index.mdx`. Keep the examples, data flows and compatibility notes for each client in `packages/<slug>/README.md`. The matching page in `docs/integrations` adds the page title, summary and installation command. Its Leadtype include expands the README during generation. A change to the README reaches both the website and the installed documentation.

When adding an integration, add its MDX page, a link in `docs/integrations.mdx` and a navigation entry in `docs/docs.config.ts`. Use the package directory as the slug. Keep vendor commands, consent states and example fields aligned with the exported TypeScript API. Use synthetic account identifiers. Link to another guide at its canonical `/docs/...` URL.

## Generate website data

`pnpm run docs:site` generates Markdown pages under `build/site/docs`, the search index, `sitemap.xml`, `llms.txt` and `llms-full.txt` for `https://ownside.dev`. The website renders the MDX under `/docs` and serves those generated files alongside the HTML routes. A URL such as `/docs/integrations/meta` should render the page, while `/docs/integrations/meta.md` serves Markdown.

A separate website can consume the source using the following collection in its root `leadtype.config.ts`. Pin the public tag for a release or the reviewed public commit for a documentation update.

```ts
import { defineCollection, defineDocsConfig } from "leadtype";

export default defineDocsConfig({
  collections: {
    docs: defineCollection({
      cacheDir: ".leadtype/ownside",
      dir: "docs",
      prefix: "/docs",
      ref: "ownside@0.0.1",
      repository: "https://github.com/inthhq/ownside",
      sourceConfig: true,
    }),
  },
  product: {
    docs: "https://ownside.dev/docs",
    homepage: "https://ownside.dev",
    kind: "library",
    name: "Ownside",
    repository: "https://github.com/inthhq/ownside",
    tagline: "Third-party integrations. First-party code.",
  },
});
```

Use the same pinned Leadtype version as this repository. Run these commands from the site root.

```sh
pnpm exec leadtype sync --src . --refresh
pnpm exec leadtype generate --src .leadtype/ownside --out public --base-url https://ownside.dev
```

Point generation at the synced repository root. Leadtype stages only the collection directory when generating from the site config. The integrations include sibling `packages/*/README.md` files, so staging just `docs/` would drop the client examples. The generated `public/docs/integrations/meta.md` must contain `pixel.pageView()`.

Render the cached `.leadtype/ownside/docs` pages with Leadtype's [MDX source plugins](https://leadtype.dev/docs/reference/mdx) so that the includes also resolve in HTML. Use the cached navigation in `docs/docs.config.ts`. Pin the same public revision for page rendering and search.

## Check a package before publishing

`pnpm run docs:check` lints the source and verifies every guide in the website index, navigation, search, sitemap and offline bundle. The `ownside` prepack step runs the same command. After `pnpm run build`, run `pnpm run pack:check` to verify that the archive contains `AGENTS.md`, `SKILL.md` and the integration guides. Generated files are ignored by Git. The scoped packages ship their individual README.
