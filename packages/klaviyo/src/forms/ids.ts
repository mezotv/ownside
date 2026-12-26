let last = 0;
/** Klaviyo numbers open forms and their parts with one counter for the page. */
export const nextNumber = () => {
  last += 1;
  return String(last);
};
