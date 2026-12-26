export interface RawMetrics {
  bannerInitAt?: number;
  bannerReadyAt?: number;
  bannerRendered: boolean;
  bannerStartAt?: number;
  geolocationReceivedAt?: number;
  geolocationRequestInCriticalPath: boolean;
  geolocationRequestedAt?: number;
  matchedBannerType?: number;
  numSettings?: number;
  usesGeolocation: boolean;
  usesGpc: boolean;
}

/** Timings that the `hsCookieBanner` global offers. */
export const bannerMetrics = () => {
  const raw: RawMetrics = {
    bannerRendered: false,
    geolocationRequestInCriticalPath: false,
    usesGeolocation: false,
    usesGpc: false,
  };
  return {
    getPerfMetrics: () => {
      const {
        geolocationReceivedAt: received,
        geolocationRequestedAt: requested,
        usesGeolocation,
        ...rest
      } = raw;
      const isComplete = [
        rest.numSettings,
        rest.bannerInitAt,
        rest.bannerStartAt,
        rest.bannerReadyAt,
      ].every((value) => value !== undefined);
      const isLocated = received !== undefined && requested !== undefined;
      if (!isComplete || (usesGeolocation && !isLocated)) {
        return;
      }
      return {
        ...rest,
        geolocationRequestDuration:
          usesGeolocation && isLocated ? received - requested : undefined,
      };
    },
    rawPerfMetrics: raw,
  };
};
export type BannerMetrics = ReturnType<typeof bannerMetrics>;
export const timeNow = () => Math.round(performance.now());
