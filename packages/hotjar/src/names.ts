/** Where Hotjar keeps what it knows about the visitor. */
export const names = {
  attributes: "_hjUserAttributes",
  cached: "_hjHasCachedUserAttributes",
  closed: "_hjClosedSurveyInvites",
  done: "_hjDonePolls",
  hash: "_hjUserAttributesHash",
  minimized: "_hjMinimizedPolls",
  session: (siteId: number) => `_hjSession_${siteId}`,
  test: "hj-uut",
  testProgress: "hj-uut-progress",
  viewport: "hjViewportId",
  visitor: (siteId: number) => `_hjSessionUser_${siteId}`,
} as const;
