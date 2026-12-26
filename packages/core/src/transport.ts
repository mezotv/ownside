export const tryBeacon = (
  url: string | URL,
  body?: BodyInit,
  nav: Pick<Navigator, "sendBeacon"> = navigator
) => {
  try {
    return nav.sendBeacon(url, body);
  } catch {
    return false;
  }
};
