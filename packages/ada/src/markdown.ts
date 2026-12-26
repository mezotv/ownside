import { element } from "@ownside/widget/dom";
import { renderContent } from "@ownside/widget/rich-text";
import { tokenizeMarkdown } from "@ownside/widget/tokens";

interface Item {
  children: List[];
  text: string;
}
interface List {
  /** How far the markers stand from the left. */
  depth: number;
  items: Item[];
  ordered: boolean;
  type: "list";
}
interface Table {
  head: string[];
  rows: string[][];
  type: "table";
}
type Block =
  | List
  | Table
  | { type: "code" | "heading" | "paragraph" | "quote"; text: string }
  | { type: "rule" };

// These patterns read text of any length, so each of them needs one pass at most.
const bullet =
  /^(?<indent>\s*)(?:[*+-]|(?<number>\d{1,9})[.)])\s+(?<text>\S.*|)$/u;
const heading = /^#{1,6}\s+(?<text>\S.*)$/u;
const rule = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/u;
const underline = /^:?-+:?$/u;
const fence = /^\s*(?:```|~~~)/u;

const cellsOf = (line: string) =>
  line
    .trim()
    .replaceAll(/^\||\|$/gu, "")
    .split("|")
    .map((cell) => cell.trim());
/** The most columns of a table. Every row is drawn with all of them. */
const mostColumns = 100;
/** Text of a heading without the marks that can close it. */
const headingIn = (line: string) => {
  const text = heading.exec(line)?.groups?.text?.trimEnd();
  if (text === undefined) {
    return;
  }
  let end = text.length;
  while (text[end - 1] === "#") {
    end -= 1;
  }
  return text.slice(0, end).trimEnd() || text.slice(0, 1);
};
const readTable = (lines: readonly string[]): Table | undefined => {
  const [first = "", second = "", ...others] = lines;
  const head = cellsOf(first);
  const marks = cellsOf(second);
  return first.includes("|") &&
    head.length <= mostColumns &&
    head.length === marks.length &&
    marks.every((mark) => underline.test(mark))
    ? { head, rows: others.map(cellsOf), type: "table" }
    : undefined;
};
const addNested = (list: List, item: Item, depth: number, ordered: boolean) => {
  const last = list.items.at(-1);
  if (depth < list.depth + 2 || !last) {
    list.items.push(item);
    return;
  }
  const inner = last.children.at(-1);
  if (inner && inner.ordered === ordered) {
    addNested(inner, item, depth, ordered);
  } else {
    last.children.push({ depth, items: [item], ordered, type: "list" });
  }
};

/** Split a message into paragraphs, lists and the other blocks that bots write. */
export const parseBlocks = (source: string) => {
  const blocks: Block[] = [];
  let lines: string[] = [];
  let code: string[] | undefined;
  const flush = () => {
    if (lines.length > 0) {
      blocks.push(
        readTable(lines) ?? { text: lines.join("\n"), type: "paragraph" }
      );
      lines = [];
    }
  };
  const addItem = (text: string, ordered: boolean, depth: number) => {
    const last = blocks.at(-1);
    const item: Item = { children: [], text };
    const isInner = last?.type === "list" && depth >= last.depth + 2;
    if (last?.type === "list" && (isInner || last.ordered === ordered)) {
      addNested(last, item, depth, ordered);
    } else {
      blocks.push({ depth, items: [item], ordered, type: "list" });
    }
  };
  for (const line of source.split(/\r?\n/u)) {
    if (fence.test(line)) {
      flush();
      if (code) {
        blocks.push({ text: code.join("\n"), type: "code" });
        code = undefined;
      } else {
        code = [];
      }
    } else if (code) {
      code.push(line);
    } else if (line.trim() === "") {
      flush();
    } else if (rule.test(line)) {
      flush();
      blocks.push({ type: "rule" });
    } else {
      const item = bullet.exec(line)?.groups;
      const title = headingIn(line);
      if (item) {
        flush();
        const depth = item.indent?.length ?? 0;
        addItem(item.text ?? "", item.number !== undefined, depth);
      } else if (title) {
        flush();
        blocks.push({ text: title, type: "heading" });
      } else if (line.startsWith(">")) {
        flush();
        blocks.push({ text: line.replace(/^>\s?/u, ""), type: "quote" });
      } else {
        lines.push(line);
      }
    }
  }
  if (code) {
    blocks.push({ text: code.join("\n"), type: "code" });
  }
  flush();
  return blocks;
};

const inline = (value: string) => renderContent({ type: "markdown", value });

const renderList = ({ items, ordered }: List): HTMLElement =>
  element(
    ordered ? "ol" : "ul",
    {},
    ...items.map((item) =>
      element("li", {}, inline(item.text), ...item.children.map(renderList))
    )
  );
const renderTable = ({ head, rows }: Table) =>
  element(
    "div",
    { class: "table", tabindex: 0 },
    element(
      "table",
      {},
      element(
        "thead",
        {},
        element(
          "tr",
          {},
          ...head.map((cell) => element("th", {}, inline(cell)))
        )
      ),
      element(
        "tbody",
        {},
        ...rows.map((row) =>
          element(
            "tr",
            {},
            ...head.map((_cell, index) =>
              element("td", {}, inline(row[index] ?? ""))
            )
          )
        )
      )
    )
  );
const renderBlock = (block: Block) => {
  switch (block.type) {
    case "code": {
      return element("pre", {}, element("code", {}, block.text));
    }
    case "heading": {
      return element("p", { class: "title" }, inline(block.text));
    }
    case "list": {
      return renderList(block);
    }
    case "quote": {
      return element("blockquote", {}, inline(block.text));
    }
    case "rule": {
      return element("hr");
    }
    case "table": {
      return renderTable(block);
    }
    default: {
      return element("p", {}, inline(block.text));
    }
  }
};

/** Build the elements for a message. Text never becomes markup. */
export const renderMarkdown = (source: string) =>
  parseBlocks(source).map((block) => renderBlock(block));

/** A short text stays on the line unless it has several paragraphs. */
export const renderLine = (source: string) => {
  const [only, ...others] = parseBlocks(source);
  return only?.type === "paragraph" && others.length === 0
    ? [inline(only.text)]
    : renderMarkdown(source);
};

const inlineText = (source: string) =>
  tokenizeMarkdown(source)
    .map((token) => (token.type === "break" ? " " : token.text))
    .join("");

const itemTexts = ({ items }: List): string[] =>
  items.flatMap((item) => [
    inlineText(item.text),
    ...item.children.flatMap(itemTexts),
  ]);

/** The words of a message without its markup. */
export const plainText = (source: string) =>
  parseBlocks(source)
    .flatMap((block) => {
      if (block.type === "list") {
        return itemTexts(block);
      }
      if (block.type === "table") {
        return [block.head, ...block.rows].flat().map(inlineText);
      }
      return block.type === "rule" ? [] : [inlineText(block.text)];
    })
    .join(" ")
    .trim();
