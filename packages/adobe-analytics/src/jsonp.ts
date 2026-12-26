/** The record in an answer such as `callback({…})`. Long answers take linear time. */
export const calledWith = (text: string) => {
  const start = text.indexOf("({");
  const end = text.lastIndexOf("})");
  return start !== -1 && end > start
    ? text.slice(start + 1, end + 1)
    : undefined;
};
/** The record in an answer such as `answer = {…}`. */
export const assignedIn = (text: string) => {
  const start = /[=]\s*\{/u.exec(text);
  return start
    ? text.slice(start.index + start[0].length - 1, text.lastIndexOf("}") + 1)
    : undefined;
};
