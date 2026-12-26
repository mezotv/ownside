const styles = `
.dev-modal{position:fixed;right:20px;bottom:20px;z-index:99999;max-width:340px;max-height:180px;padding:14px;border-radius:8px;background:#f6f6f7;color:#21272f;font:14px sans-serif;box-shadow:0 5px 20px rgb(0 0 0/30%)}
.dev-modal p{display:flex;gap:6px;margin:4px 0}
.dev-modal .title{font-size:11px;font-weight:500;text-transform:uppercase}
.dev-modal .text{overflow-wrap:anywhere}
.dev-modal .mark{flex:none;width:10px;height:10px;margin-top:4px;border-radius:50%}
.dev-modal .close-btn{position:absolute;top:2px;right:8px;border:0;background:none;cursor:pointer;font-weight:700}
.dev-modal #event-log{max-height:100px;overflow-y:auto}`;

const line = (color: string, message: string) => {
  const row = document.createElement("p");
  const mark = document.createElement("span");
  mark.className = "mark";
  mark.style.background = color;
  const text = document.createElement("span");
  text.className = "text";
  text.textContent = message;
  row.append(mark, text);
  return row;
};

/** Show the outcome of each event on the page during local development. */
export const openDebugPanel = (
  signal: AbortSignal,
  hostname: string,
  healthUrl: string | undefined
) => {
  const style = document.createElement("style");
  style.textContent = styles;
  const panel = document.createElement("div");
  panel.className = "dev-modal";
  const close = document.createElement("button");
  close.className = "close-btn";
  close.type = "button";
  close.ariaLabel = "Close";
  close.textContent = "×";
  close.addEventListener("click", () => panel.remove(), { signal });
  const title = document.createElement("p");
  title.className = "title";
  title.textContent = "onedollarstats debug window";
  const log = document.createElement("div");
  log.id = "event-log";
  panel.append(
    close,
    title,
    line("gray", `Tracking localhost as ${hostname}`),
    log
  );
  document.head.append(style);
  document.body.append(panel);
  signal.addEventListener("abort", () => {
    style.remove();
    panel.remove();
  });
  let blocked = false;
  if (healthUrl) {
    const image = new Image(1, 1);
    image.addEventListener(
      "error",
      () => {
        blocked = true;
        title.after(
          line(
            "orange",
            "Health check failed - ad blocker might be interfering."
          )
        );
      },
      { signal }
    );
    image.src = healthUrl;
  }
  return (message: string, sent: boolean) => {
    if (!blocked) {
      log.append(line(sent ? "green" : "red", message));
      log.scrollTop = log.scrollHeight;
    }
  };
};
