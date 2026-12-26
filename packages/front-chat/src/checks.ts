const address = /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]{2,}$/u;
const phone = /^(?:\+[1-9]{1,4}[ -]?)?\d{2,3}[ -]?\d{3,4}[ -]?\d{3,4}[ -]?$/u;
export const isEmail = (value: string) => address.test(value.trim());
export const isPhone = (value: string) => phone.test(value.trim());
/** Keys that a number field accepts. */
export const isNumberKey = (key: string) =>
  /^\d$/u.test(key) || key === "Backspace" || key === "Tab" || key === "Enter";
