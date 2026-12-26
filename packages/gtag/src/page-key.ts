const indexFile = /\/(?:index\.\w+)?$/u;

/** The host and path of a page in the form that Google cookies hash. */
export const pageKey = ({
  hostname,
  pathname,
}: Pick<Location, "hostname" | "pathname"> = location) => {
  const labels = hostname.split(".");
  const host =
    labels.length > 2 ? hostname.replace(/^www\d*\./u, "") : hostname;
  return `${host}${pathname.replace(indexFile, "")}`.toLowerCase();
};
