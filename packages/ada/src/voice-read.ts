import type { Ui } from "./ui.js";

const name = "ownside-ada-unspoken";
const pace = 100;

const textNodes = (root: Node) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let node = walker.nextNode();
  while (node) {
    if (node instanceof Text) {
      nodes.push(node);
    }
    node = walker.nextNode();
  }
  return nodes;
};
/** Everything after the first characters. */
const restOf = (root: Node, spoken: number) => {
  const nodes = textNodes(root);
  const last = nodes.at(-1);
  let left = spoken;
  for (const node of nodes) {
    if (left < node.length && last) {
      const range = new Range();
      range.setStart(node, left);
      range.setEnd(last, last.length);
      return range;
    }
    left -= node.length;
  }
};

/** Show how far the agent is in the text of its reply. */
export const createReading = (
  { engine, scope }: Ui,
  find: (turn: number) => HTMLElement | undefined
) => {
  const { state, voice } = engine;
  let row: HTMLElement | undefined;
  const clear = () => {
    row?.removeAttribute("aria-current");
    row = undefined;
    CSS.highlights?.delete(name);
  };
  const update = () => {
    const turn = state.voice?.phase === "speaking" ? voice.speaking : undefined;
    const next = turn === undefined ? undefined : find(turn);
    if (next !== row) {
      clear();
      row = next;
      row?.setAttribute("aria-current", "true");
    }
    const text = row?.querySelector(".prose");
    if (!text || !CSS.highlights) {
      return;
    }
    const range = restOf(text, voice.spoken(text.textContent.length));
    if (range) {
      CSS.highlights.set(name, new Highlight(range));
    } else {
      CSS.highlights.delete(name);
    }
  };
  scope.interval(() => {
    if (row || state.voice) {
      update();
    }
  }, pace);
  scope.add(clear);
};
