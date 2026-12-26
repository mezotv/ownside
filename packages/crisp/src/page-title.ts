const pattern = /^💬\d+ - /u;

/** Show the number of unread messages in the title of the tab. */
export const showUnreadTitle = (count: number) => {
  const plain = document.title.replace(pattern, "");
  const next = count ? `💬${count} - ${plain}` : plain;
  if (next !== document.title) {
    document.title = next;
  }
};
