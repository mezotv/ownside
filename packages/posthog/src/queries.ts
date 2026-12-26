/** Edit query parameters as text, so that values the caller encoded stay untouched. */
const split = (url: string) => {
  const hashAt = url.indexOf("#");
  const page = hashAt === -1 ? url : url.slice(0, hashAt);
  const queryAt = page.indexOf("?");
  return {
    hash: hashAt === -1 ? "" : url.slice(hashAt),
    pairs:
      queryAt === -1
        ? []
        : page
            .slice(queryAt + 1)
            .split("&")
            .filter(Boolean),
    path: queryAt === -1 ? page : page.slice(0, queryAt),
  };
};
const nameOf = (pair: string) => pair.split("=")[0] ?? "";
const join = (path: string, pairs: readonly string[], hash: string) =>
  `${path}${pairs.length > 0 ? `?${pairs.join("&")}` : ""}${hash}`;

export const withQuery = (
  url: string,
  values: Record<string, string | number | undefined>
) => {
  const { hash, pairs, path } = split(url);
  const added = Object.entries(values).flatMap(([name, value]) =>
    value === undefined
      ? []
      : [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`]
  );
  const replaced = new Set(added.map(nameOf));
  return join(
    path,
    [...pairs.filter((pair) => !replaced.has(nameOf(pair))), ...added],
    hash
  );
};
export const withoutQuery = (url: string, name: string) => {
  const { hash, pairs, path } = split(url);
  return join(
    path,
    pairs.filter((pair) => nameOf(pair) !== name),
    hash
  );
};
