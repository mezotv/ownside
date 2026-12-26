const name = ".klaviyo-product-recs";
const read = (part: string) => `var(--kl-recs-${part})`;

export const styles = `
${name}-slot {
  font-family: ${read("font")}; margin: 48px ${read("margin")} 0; max-width: ${read("max-width")}; overflow: hidden;
  padding: ${read("padding")};
}
${name}-header { align-items: center; display: flex; justify-content: space-between; margin-bottom: 16px; }
${name}-heading {
  color: inherit; font-family: var(--font-heading-family, inherit);
  font-size: calc(var(--font-heading-scale, 1) * var(--font-body-scale, 1) * 24px);
  font-style: var(--font-heading-style, normal); font-weight: var(--font-heading-weight, bold);
  letter-spacing: calc(var(--font-heading-scale, 1) * var(--font-body-scale, 1) * 0.6px);
  line-height: calc(1 + 0.3 / max(1, var(--font-heading-scale, 1))); margin: 0;
}
${name}-arrows { display: flex; gap: 8px; }
${name}-arrows button {
  background: color-mix(in srgb, currentColor 8%, transparent); border: 0; border-radius: 50%; color: inherit;
  cursor: pointer; display: flex; padding: 8px;
}
${name}-arrows button:disabled { cursor: default; opacity: 0.3; pointer-events: none; }
${name}-row {
  display: flex; gap: ${read("gap")}; overflow-x: auto; scroll-behavior: smooth; scrollbar-width: none;
}
@media (prefers-reduced-motion: reduce) { ${name}-row { scroll-behavior: auto; } }
${name}-card {
  color: ${read("text")}; display: flex; flex-direction: column; flex-shrink: 0; font-family: inherit; gap: 8px;
  max-width: calc(100% - ${read("gap")} / 2); scroll-margin-inline: calc(${read("gap")} / 2);
  text-decoration: none; text-transform: ${read("case")}; width: ${read("small")};
}
${name}-card:first-child { scroll-margin-left: 0; }
${name}-card:last-child { scroll-margin-right: 0; }
@media (min-width: 750px) { ${name}-card { width: ${read("medium")}; } }
@media (min-width: 990px) { ${name}-card { width: ${read("large")}; } }
${name}-card-image {
  aspect-ratio: ${read("ratio")}; background: color-mix(in srgb, currentColor 8%, transparent);
  border-radius: ${read("corner")}; overflow: hidden; position: relative;
}
${name}-card-image img { height: 100%; object-fit: cover; width: 100%; }
${name}-card-name { line-height: 1.4; }
${name}-favorites-btn {
  align-items: center; background: ${read("heart-fill")}; border: 0; border-radius: 50%; color: ${read("heart")};
  cursor: pointer; display: flex; height: 28px; justify-content: center; padding: 0; position: absolute; right: 12px;
  top: 8px; width: 28px;
}
${name}-atc-container {
  background: rgb(255 255 255 / 85%); border-radius: 0 0 ${read("corner")} ${read("corner")}; inset: auto 0 0;
  opacity: 0; padding: 8px 12px; position: absolute; transition: opacity 0.15s ease;
}
${name}-card-image:hover ${name}-atc-container, ${name}-card-image:focus-within ${name}-atc-container,
${name}-atc-container--picker { opacity: 1; }
@media (hover: none) { ${name}-atc-container { opacity: 1; } }
${name}-atc-btn, ${name}-atc-confirm-btn {
  background: ${read("button-fill")}; border: 0; color: ${read("button-text")}; cursor: pointer; font-family: inherit;
}
${name}-atc-btn {
  border-radius: ${read("corner")}; font-size: 12px; padding: 8px 12px; text-transform: ${read("case")}; width: 100%;
}
${name}-atc-btn:disabled, ${name}-atc-confirm-btn:disabled { cursor: not-allowed; opacity: 0.6; }
${name}-atc-picker-row { align-items: center; display: flex; gap: 4px; }
${name}-atc-variant-select {
  background: #fff; border: 1px solid #c4c9cf; border-radius: 8px; color: inherit; cursor: pointer; flex: 1;
  font-family: inherit; font-size: 14px; height: 32px; min-width: 0; padding: 0 8px;
}
${name}-atc-confirm-btn { border-radius: 8px; flex: none; font-size: 18px; height: 32px; line-height: 1; padding: 0; width: 32px; }
`;
