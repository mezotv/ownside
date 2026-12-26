import { readStorage, writeStorage } from "@ownside/core/storage";

export const localArea = "localStorage";
const prefix = "crisp-client/";

export const readStamp = (...path: string[]) =>
  readStorage(localArea, prefix + path.join("/"));
export const writeStamp = (value: string | null, ...path: string[]) =>
  writeStorage(localArea, prefix + path.join("/"), value);

const clearArea = (open: () => Storage) => {
  try {
    const area = open();
    for (const key of Object.keys(area)) {
      if (key.startsWith(prefix)) {
        area.removeItem(key);
      }
    }
  } catch {
    // The page may not be allowed to use storage.
  }
};

/** Remove everything this client stored for the page. */
export const clearStamps = () => {
  clearArea(() => localStorage);
  clearArea(() => sessionStorage);
};
