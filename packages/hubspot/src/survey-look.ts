/** Names that HubSpot's survey pages and sites rely on. */
export const surveyNames = {
  expanded: "hs-feedback-expanded",
  fetcher: "hs-feedback-fetcher",
  leaving: "hs-feedback-slid-out",
  marker: "hs-feedback-visible-marker",
  shown: "hs-feedback-shown",
  ui: "hs-feedback-ui",
};
const { expanded, fetcher, leaving, shown, ui } = surveyNames;
const box = `#${ui}`;
const chat = "#hubspot-messages-iframe-container";
const isLow = ":not(.hs-feedback-top)";
const wide = "hs-feedback-extended-width";
const popup = (place: string) => `.leadinModal-theme-${place}`;
const hide = (...selectors: string[]) =>
  `${selectors.join(",")}{display:none!important}`;
const slide = (side: string, distance: number) => {
  const away = `transform:translateY(${distance}%)`;
  return `@keyframes hs-survey-in-${side}{from{${away}}}@keyframes hs-survey-out-${side}{to{${away}}}
${box}.hs-feedback-${side}{animation-name:hs-survey-in-${side}}
${box}.hs-feedback-${side}.${leaving}{animation-fill-mode:forwards;animation-name:hs-survey-out-${side}}`;
};
const besides = (side: string, other: string) =>
  `${box}.hs-feedback-${side}.${shown}~${popup(`bottom-${other}-corner`)}`;

/** Where surveys appear, how wide they are, and which other pop-ups make way. */
export const surveyStyle = `
${box}{animation-duration:.4s;animation-timing-function:ease-out;display:none;height:0;max-width:100%;overflow:hidden;position:fixed;z-index:2147483647}
${box}.${shown}{display:block}
#${fetcher}{display:none}
${slide("left", 100)}
${slide("right", 100)}
${slide("top", -100)}
${box}>iframe{height:100%;width:100%}
${box}${isLow}{bottom:0}
${box}.hs-feedback-left{left:0}
${box}.hs-feedback-right{right:0}
${box}.hs-feedback-top{left:0;top:0;width:100%}
${box}.hs-feedback-nps${isLow}{width:480px}
${box}.hs-feedback-csat${isLow}{width:350px}
${box}.hs-feedback-csat${isLow}:not(.${expanded}):not(.hs-feedback-mobile){width:450px}
${box}.hs-feedback-csat.${wide}${isLow}{width:550px!important}
${box}${isLow}:not(.hs-feedback-callout,.hs-feedback-desktop),${box}.${expanded}${isLow}:not(.hs-feedback-desktop){width:100%!important}
${hide(`${box}.${shown}~:is(#tally-widget-container,#wootric-modal)`)}
${hide(
  `${box}.hs-feedback-right.${shown}:not(.hs-feedback-no-mobile)~${chat}`,
  `${box}.hs-feedback-right.${shown}:not(.hs-feedback-mobile)~${chat}`,
  `${box}.hs-feedback-left.hs-feedback-mobile.${shown}:not(.hs-feedback-no-mobile)~${chat}`,
  `${box}.hs-feedback-top.${shown}:not(.hs-feedback-mobile.hs-feedback-no-mobile)~${popup("top")}`,
  `${box}.hs-feedback-mobile.${shown}:not(.hs-feedback-no-mobile,.hs-feedback-top)~:is(${popup("bottom-left-corner")},${popup("bottom-right-corner")})`,
  ...["left", "right"].map(
    (side) =>
      `${box}.hs-feedback-${side}.${shown}:not(.hs-feedback-mobile)~${popup(`bottom-${side}-corner`)}`
  )
)}
@media only screen and (min-width:544px) and (max-width:970px){${hide(besides("left", "right"), besides("right", "left"))}}
@media only screen and (max-width:966px){${hide(`${box}.hs-feedback-left.${shown}~${chat}`)}}
${box}.hs-feedback-mobile.hs-feedback-no-mobile{display:none}
`;
