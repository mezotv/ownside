export type EventProps = Record<string, string | number | boolean>;

export interface OneDollarStatsOptions {
  /** Report page views automatically. The page can override this in its markup. */
  autocollect?: boolean;
  /** Send events from localhost and desktop apps, marked as debug events. */
  devmode?: boolean;
  /** Use the fragment as the path, for hash-based routers. */
  hashRouting?: boolean;
  /** The bare host name to report, such as `docs.example.com`. Localhost needs one. */
  hostname?: string;
  /** Properties for every page view. */
  props?: Record<string, string>;
  /** The collector's address. */
  url?: string;
}
