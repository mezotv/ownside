const minute = 60_000;

/** Say how long ago something happened. */
export const timeAgo = (date: string | undefined, now = Date.now()) => {
  const time = new Date(date ?? "");
  if (!date || Number.isNaN(time.getTime())) {
    return "";
  }
  const minutes = Math.floor((now - time.getTime()) / minute);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (minutes < 1) {
    return "Just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  if (hours < 24) {
    return `${hours}h ago`;
  }
  if (days === 1) {
    return "Yesterday";
  }
  return days < 7 ? `${days}d ago` : time.toLocaleDateString();
};

/** Marks of Markdown that a one-line preview leaves out, in the order of removal. */
const marks: readonly [pattern: RegExp, replacement: string][] = [
  [/```[^]*?```/gu, ""],
  [/`(?<text>[^`]+)`/gu, "$<text>"],
  [/!\[[^\]]*\]\([^)]+\)/gu, ""],
  [/\[(?<text>[^\]]+)\]\([^)]+\)/gu, "$<text>"],
  [/^(?:#{1,6}\s+|>\s*|[-*_]{3,}\s*$|\s*[-*+]\s+|\s*\d+\.\s+)/gmu, ""],
  [/(?<mark>\*\*|~~|__|\*|_)(?<text>[^*_~]+)\k<mark>/gu, "$<text>"],
  [/<[^>]*>|[<>]/gu, ""],
  [/\n{2,}/gu, "\n"],
];
const longestPreview = 60;

export const previewOf = (message = "") => {
  let text = message;
  for (const [pattern, replacement] of marks) {
    text = text.replace(pattern, replacement);
  }
  text = text.trim();
  if (!text) {
    return "No messages yet";
  }
  return text.length > longestPreview
    ? `${text.slice(0, longestPreview - 3)}...`
    : text;
};

export const statusText = (status: string) => {
  const words = status.replaceAll("_", " ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

export const isEmail = (text: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(text);

const hostOf = (domain: string) =>
  /^(?:https?:\/\/)?(?<host>[^/?:]*)/u.exec(domain)?.groups?.host ?? "";

/** Whether the project allows the widget on this host. An empty list allows all. */
export const allowsHost = (
  domains: readonly string[],
  hostname = location.hostname
) =>
  domains.length === 0 ||
  !hostname ||
  domains.map(hostOf).some((domain) => {
    if (domain.startsWith("*.")) {
      return hostname === domain.slice(2) || hostname.endsWith(domain.slice(1));
    }
    return domain !== "" && hostname === domain;
  });
