import ultraciteFmt from "ultracite/oxfmt";
import core from "ultracite/oxlint/core";
import { configDefaults, defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ...ultraciteFmt,
    ignorePatterns: [
      ...(ultraciteFmt.ignorePatterns ?? []),
      "tools/oxlint/anti-slop/**",
    ],
  },
  lint: {
    extends: [core],
    ignorePatterns: [
      ...(core.ignorePatterns ?? []),
      "tools/oxlint/anti-slop/**",
    ],
    jsPlugins: [
      {
        name: "anti-slop",
        specifier: "./tools/oxlint/anti-slop/index.ts",
      },
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
    ],
    overrides: [
      // The umbrella entry point re-exports all vendors. Oxlint can only
      // count their modules after the workspace dependencies are built.
      {
        files: ["packages/ownside/src/index.ts"],
        rules: { "oxc/no-barrel-file": "off" },
      },
    ],
    rules: {
      "anti-slop/no-chained-type-assertions": "error",
      "anti-slop/no-conditional-empty-object-spread": "error",
      "anti-slop/no-known-value-widening": "error",
      "anti-slop/no-module-mocking": "error",
      "anti-slop/no-object-parameters": "error",
      "anti-slop/no-reflect-apply": "error",
      "anti-slop/no-reflect-get": "error",
      "anti-slop/no-runtime-typeof": "error",
      "anti-slop/no-shape-in-symbol-names": "error",
      "anti-slop/no-unknown-parameters": "error",
      "anti-slop/no-unknown-returns": "error",
      "anti-slop/no-unknown-type-aliases": "error",
      "anti-slop/no-unsafe-dictionary-type": "error",
      "anti-slop/no-widen-then-assert": "error",
      "anti-slop/require-safety-comment-for-type-assertion": "error",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
  },
  staged: {
    "*": "vp check --fix",
  },
  test: {
    environment: "node",
    exclude: [...configDefaults.exclude, "**/e2e/**", "apps/**", "packages/**"],
  },
});
