/** Partners receive data over the web only, so other schemes are refused. */
export const isWebAddress = (value: string) =>
  URL.canParse(value, location.href) &&
  /^https?:$/u.test(new URL(value, location.href).protocol);
