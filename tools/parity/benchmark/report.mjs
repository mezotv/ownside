import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { names, setups } from "./groups.ts";

export const columns =
  "profile,kind,run,LCP,INP,CLS,FCP,load,heroEnd,heroRenderDelay,ttfb,hydrated,js,requestCount,tagBytes,longTasks,actions";
const labels = {
  desktop: "Desktop",
  mobile: "Mobile",
  priority: "Mobile, photo prioritized",
};
const clients = { fp: "Ownside", none: "No tags", vendor: "Original tags" };
const p75 = (values) =>
  values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.75) - 1];
const milliseconds = (value) =>
  `${Math.round(value).toLocaleString("en-US")} ms`;
const layout = (value) => {
  if (value === 0) {
    return "0";
  }
  return value < 0.001 ? "<0.001" : value.toFixed(3);
};

export const summarize = (csv, local = false) => {
  const [header, ...lines] = csv.trim().split(/\r?\n/u);
  assert.equal(header, columns, "Unexpected measurement columns");
  const fields = columns.split(",");
  const groups = local ? setups.filter((s) => s !== "vendor") : setups;
  assert.equal(
    lines.length,
    12 * groups.length * names.length,
    "Incomplete run"
  );
  const visits = new Map();
  for (const line of lines) {
    const cells = line.split(",");
    assert.equal(cells.length, fields.length);
    const [profile, kind, run] = cells;
    const values = cells.slice(2);
    assert.ok(
      values.every((v) => v.trim() !== "" && Number.isFinite(Number(v))),
      "Invalid metric"
    );
    const row = Object.fromEntries(
      fields.slice(2).map((k, i) => [k, Number(values[i])])
    );
    assert.equal(row.actions, 6);
    assert.ok(row.LCP > 0 && row.INP > 0 && row.CLS >= 0, "Invalid Web Vitals");
    assert.ok(
      kind === "none" ? row.tagBytes === 0 : row.tagBytes > 0,
      "Unexpected script size"
    );
    visits.set(`${profile}/${kind}/${run}`, row);
  }
  const result = [
    "| Profile | Scripts | LCP | INP | CLS | Load | Hydration | JS time | Tags (gzip) |",
    "| --- | --- | --: | --: | --: | --: | --: | --: | --: |",
  ];
  for (const profile of names) {
    for (const kind of groups) {
      const rows = Array.from({ length: 12 }, (_, i) => {
        const key = `${profile}/${kind}/${i + 1}`;
        const row = visits.get(key);
        assert.ok(row, `Missing visit ${key}`);
        return row;
      });
      const at = (key) => p75(rows.map((row) => row[key]));
      assert.ok(
        rows.every((r) => r.tagBytes === rows[0].tagBytes),
        "Script sizes changed within run"
      );
      const cells = [
        labels[profile],
        clients[kind],
        milliseconds(at("LCP")),
        milliseconds(at("INP")),
        layout(at("CLS")),
        milliseconds(at("load")),
        milliseconds(at("hydrated")),
        milliseconds(at("js")),
        `${(at("tagBytes") / 1000).toFixed(1)} kB`,
      ];
      result.push(`| ${cells.join(" | ")} |`);
    }
  }
  return `${result.join("\n")}\n`;
};

export const report = async (file, local = false) =>
  summarize(await readFile(file, "utf-8"), local);
if (import.meta.main) {
  const input = process.argv[2] ?? new URL("f15d030.csv", import.meta.url);
  process.stdout.write(await report(input));
}
