const day = "DD";
const month = "MM";
const year = "YYYY";
const hours = "hh";
const minutes = "mm";
interface Piece {
  end: number;
  name: string;
  start: number;
}
/** The first digit above which a second one cannot follow. */
const highestStart = new Map([
  [day, 3],
  [hours, 2],
  [minutes, 5],
  [month, 1],
]);
const ranges = new Map<string, readonly [number, number]>([
  [day, [1, 31]],
  [hours, [1, 23]],
  [minutes, [1, 59]],
  [month, [1, 12]],
  [year, [0, 9999]],
]);
/** A date as a field shows it, and the place of the caret in it. */
export interface DateEdit {
  caret: number;
  text: string;
}

/** The text of an empty field, such as `YYYY - MM - DD`. */
const templateOf = (format: string, separator: string) => {
  const [, date = "", time = ""] =
    /^(?<date>.*?)\s*(?<time>\bhh:mm\b.*)?$/iu.exec(format.trim()) ?? [];
  return [
    date.split(separator).join(` ${separator} `),
    time.split(":").join(" : "),
  ]
    .filter(Boolean)
    .join("  ")
    .trim();
};
const isWhole = (text: string) => /^\d+$/u.test(text);
const pad = ({ name }: Piece, value: number) =>
  String(value).padStart(name.length, "0");
const splice = (text: string, start: number, more: string) =>
  text.slice(0, start) + more + text.slice(start + more.length);

/** How visitors edit a date that keeps its shape. */
export const createDateFormat = (format = "YYYY-MM-DD", separator = "-") => {
  const template = templateOf(format, separator);
  const pieces: readonly Piece[] = [
    ...template.matchAll(/YYYY|MM|DD|hh|mm/gu),
  ].map(({ 0: name, index }) => ({
    end: index + name.length,
    name,
    start: index,
  }));
  const pieceAt = (caret: number) =>
    pieces.find(({ end, start }) => caret >= start && caret <= end);
  const partOf = (text: string, name: string) => {
    const piece = pieces.find((item) => item.name === name);
    return piece && text.slice(piece.start, piece.end);
  };
  /** Digits go into the next free place. */
  const typeDigit = ({ caret, text }: DateEdit, digit: string): DateEdit => {
    // Wherever a visitor clicks into an empty field, typing begins at its start.
    const from = text === template ? 0 : caret;
    const piece = pieces.find(({ end }) => from < end);
    if (!piece) {
      return { caret, text };
    }
    const own = text.slice(piece.start, piece.end);
    const free = own.search(/\D/u);
    const place =
      free === -1 ? Math.max(from, piece.start) : piece.start + free;
    const isTooHigh =
      place === piece.start &&
      Number(digit) > (highestStart.get(piece.name) ?? 9);
    const more = isTooHigh ? `0${digit}` : digit;
    const next = place + more.length;
    const following = pieces.find(({ start }) => start >= next);
    return {
      caret: next < piece.end ? next : (following?.start ?? template.length),
      text: splice(text, place, more),
    };
  };
  /** Letters come back where the visitor takes digits away. */
  const erase = (text: string, start: number, end: number) =>
    splice(text, start, template.slice(start, end));
  const moveInto = (text: string, piece: Piece | undefined) => {
    const digits = piece && text.slice(piece.start, piece.end);
    const number = digits?.replaceAll(/\D/gu, "");
    return piece && number
      ? splice(text, piece.start, pad(piece, Number(number)))
      : text;
  };
  return {
    erase,
    /** Take one digit away, before or after the caret. */
    eraseOne(edit: DateEdit, direction: -1 | 1): DateEdit {
      let place = direction === -1 ? edit.caret - 1 : edit.caret;
      while (
        place >= 0 &&
        place < template.length &&
        !pieces.some(({ end, start }) => place >= start && place < end)
      ) {
        place += direction;
      }
      return place < 0 || place >= template.length
        ? edit
        : {
            caret: direction === -1 ? place : place + 1,
            text: erase(edit.text, place, place + 1),
          };
    },
    /** Fill up what the visitor began, such as a day of one digit. */
    finish: (text: string) => {
      let whole = text;
      for (const piece of pieces) {
        whole = moveInto(whole, piece);
      }
      return whole;
    },
    /** The start of the part of the date before or after the caret. */
    jump({ caret, text }: DateEdit, isBack: boolean): DateEdit | undefined {
      const next = isBack
        ? pieces.findLast(({ end }) => end < caret)
        : pieces.find(({ start }) => start > caret);
      return (
        next && { caret: next.start, text: moveInto(text, pieceAt(caret)) }
      );
    },
    /** A date in UTC as this field shows it. */
    show(time: number) {
      const date = new Date(time);
      const parts = new Map(
        Object.entries({
          [day]: date.getUTCDate(),
          [hours]: date.getUTCHours(),
          [minutes]: date.getUTCMinutes(),
          [month]: date.getUTCMonth() + 1,
          [year]: date.getUTCFullYear(),
        })
      );
      let text = template;
      for (const piece of pieces) {
        text = splice(
          text,
          piece.start,
          pad(piece, parts.get(piece.name) ?? 0)
        );
      }
      return text;
    },
    /** Go up or down in the part of the date at the caret. */
    step({ caret, text }: DateEdit, move: -1 | 1): DateEdit {
      const piece = pieceAt(caret);
      const [low, high] = ranges.get(piece?.name ?? "") ?? [];
      if (!piece || low === undefined || high === undefined) {
        return { caret, text };
      }
      const own = text.slice(piece.start, piece.end);
      const next =
        own === year
          ? 2000
          : Math.min(
              Math.max((Number(own.replaceAll(/\D/gu, "")) || 0) + move, low),
              high
            );
      return { caret, text: splice(text, piece.start, pad(piece, next)) };
    },
    template,
    type(edit: DateEdit, typed: string) {
      let next = edit;
      for (const digit of typed.replaceAll(/\D/gu, "")) {
        next = typeDigit(next, digit);
      }
      return next;
    },
    /** The time in UTC. An unfinished date gives `NaN`, and an untouched one nothing. */
    valueOf(text: string) {
      const names = pieces.map(({ name }) => name);
      const texts = names.map((name) => partOf(text, name) ?? "");
      if (!texts.some(isWhole)) {
        return "";
      }
      const numberOf = (name: string, usual: number) => {
        const own = partOf(text, name);
        if (own === undefined) {
          return usual;
        }
        return isWhole(own) ? Number(own) : Number.NaN;
      };
      const wanted = [
        numberOf(year, Number.NaN),
        numberOf(month, 1) - 1,
        numberOf(day, 1),
        numberOf(hours, 0),
        numberOf(minutes, 0),
      ] as const;
      const time = Date.UTC(...wanted);
      const date = new Date(time);
      // Dates that do not exist would become others, and early years later ones.
      const isReal =
        !Number.isNaN(time) &&
        wanted[0] >= 1000 &&
        date.getUTCMonth() === wanted[1] &&
        date.getUTCDate() === wanted[2] &&
        date.getUTCHours() === wanted[3] &&
        date.getUTCMinutes() === wanted[4];
      return isReal ? String(time) : "NaN";
    },
  };
};
export type DateFormat = ReturnType<typeof createDateFormat>;
