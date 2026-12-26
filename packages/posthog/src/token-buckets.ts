interface Bucket {
  tokens: number;
  time: number;
}
export interface BucketOptions {
  size: number;
  /** Tokens that return after each interval. */
  refill: number;
  /** In milliseconds. */
  interval: number;
}

/** Limit how often each key may be used. The last token of a bucket is never spent. */
export class TokenBuckets {
  readonly #buckets = new Map<string, Bucket>();
  readonly #options: BucketOptions;

  constructor(options: BucketOptions) {
    this.#options = options;
  }
  spend(key: string) {
    const { interval, refill, size } = this.#options;
    const now = Date.now();
    const bucket = this.#buckets.get(key) ?? { time: now, tokens: size };
    const periods = Math.max(Math.floor((now - bucket.time) / interval), 0);
    const available = Math.min(bucket.tokens + periods * refill, size);
    const tokens = Math.max(available - 1, 0);
    this.#buckets.set(key, { time: bucket.time + periods * interval, tokens });
    return tokens > 0;
  }
}
