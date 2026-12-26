/** What the visitor looks for in a list. */
export interface Filters {
  answers?: Record<string, string[]> | undefined;
  media: boolean;
  rating?: number | undefined;
  sort: number;
  text: string;
  variant?: string | undefined;
}

const initial: Filters = { media: false, sort: 3, text: "" };

const withoutKey = (record: Record<string, string[]>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));

/** The filters of one list. The summary above it can change them too. */
export class FilterStore {
  current: Filters = initial;
  private readonly listeners = new Set<() => void>();

  subscribe(signal: AbortSignal, listener: () => void) {
    this.listeners.add(listener);
    signal.addEventListener("abort", () => this.listeners.delete(listener), {
      once: true,
    });
  }

  private replace(filters: Filters) {
    this.current = filters;
    for (const listener of this.listeners) {
      listener();
    }
  }

  set(change: Partial<Filters>) {
    this.replace({ ...this.current, ...change });
  }

  /** Forget the filters. The order can stay. */
  clear(keepsOrder = false) {
    this.replace(
      keepsOrder ? { ...initial, sort: this.current.sort } : initial
    );
  }

  toggleRating(rating: number) {
    this.set({ rating: this.current.rating === rating ? undefined : rating });
  }

  chosen(question: string) {
    return this.current.answers?.[question] ?? [];
  }

  setAnswers(question: string, answers: string[]) {
    const others = withoutKey(this.current.answers ?? {}, question);
    this.set({
      answers: answers.length > 0 ? { ...others, [question]: answers } : others,
    });
  }

  toggleAnswer(question: string, answer: string) {
    const chosen = this.chosen(question);
    this.setAnswers(
      question,
      chosen.includes(answer)
        ? chosen.filter((item) => item !== answer)
        : [...chosen, answer]
    );
  }

  /** The number of questions that limit the list. */
  get questions() {
    return Object.values(this.current.answers ?? {}).filter(
      (answers) => answers.length > 0
    ).length;
  }

  get isActive() {
    const { media, rating, text, variant } = this.current;
    return Boolean(media || rating || text || variant || this.questions > 0);
  }
}
