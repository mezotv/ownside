import type { Context } from "./context.js";
import { encodeQuery } from "./encoding.js";
import type { Query } from "./encoding.js";
import { googleDomain } from "./regions.js";

const names = new Set([
  "aip",
  "cid",
  "dma",
  "dma_cps",
  "frm",
  "gcd",
  "gcs",
  "gtm",
  "ngs",
  "npa",
  "rcb",
  "tid",
  "uid",
]);

/** Share the visitor with Google advertising, as Google signals do. */
export const joinVisitor = (
  { place, transport }: Pick<Context, "place" | "transport">,
  hit: Query,
  { audiences, statistics }: { audiences: boolean; statistics: boolean }
) => {
  const common = {
    ...Object.fromEntries(
      Object.entries(hit).filter(([name]) => names.has(name))
    ),
    aip: "1",
  };
  if (statistics) {
    const query = encodeQuery({ v: "2", ...common });
    transport.send({
      url: `https://stats.g.doubleclick.net/g/collect?${query}`,
    });
  }
  const domain = googleDomain(place.country);
  if (audiences && domain !== "google.com") {
    const query = encodeQuery({
      _r: "4",
      slf_rd: "1",
      t: "sr",
      v: "1",
      ...common,
      z: `${Math.floor(Math.random() * 2_147_483_647)}`,
    });
    transport.send({
      method: "GET",
      url: `https://www.${domain}/ads/ga-audiences?${query}`,
    });
  }
};
