/** Simple line icons on a grid of 24 units. */
export const icons = {
  attach: "M8 12l5-5a3 3 0 0 1 4 4l-7 7a5 5 0 0 1-7-7l7-7",
  back: "M15 5l-7 7 7 7",
  blocked: "M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M6.5 6.5l11 11",
  chat: "M4 5h16v11H11l-5 4v-4H4z",
  check: "M5 12l5 5L19 7",
  close: "M6 6l12 12M18 6L6 18",
  dislike: "M8 4h9l3 9h-6v5a2 2 0 0 1-3 2l-3-7zM8 4H4v9h4",
  history: "M4 12a8 8 0 1 0 3-6M4 4v4h4M12 8v5l3 2",
  like: "M8 20h9l3-9h-6V6a2 2 0 0 0-3-2l-3 7zM8 20H4v-9h4",
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  send: "M4 12l16-8-6 16-3-7z",
  smile:
    "M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M8.5 14a4 4 0 0 0 7 0M9 9v1M15 9v1",
  star: "M12 4l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z",
} as const;
export type IconName = keyof typeof icons;
