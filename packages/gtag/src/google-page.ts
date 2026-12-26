const searchHost = /^(?:www\.)?google(?:\.com?)?(?:\.[a-z]{2}t?)?$/u;
const adHost = "www.googleadservices.com";

/** Whether the visitor comes from Google search or from an advertisement. */
export const fromGooglePage = () => {
  const host = URL.canParse(document.referrer)
    ? new URL(document.referrer).hostname
    : "";
  return host === adHost || searchHost.test(host);
};
