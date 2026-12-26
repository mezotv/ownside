import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";

/** The name of an instance in the keys of its tab. */
export const tabNameOf = ({ name, token }: { name: string; token: string }) =>
  `${name}_${token}`;

const keysOf = (name: string) => ({
  isNew: `mp_gen_new_tab_id_${name}`,
  tab: `mp_tab_id_${name}`,
});

/** Read the ID of this tab. A duplicated tab gets its own one. */
export const openTab = (name: string, signal: AbortSignal) => {
  const { isNew, tab } = keysOf(name);
  // The marker disappears on unload, so a copied marker means a copied tab.
  if (
    readStorage("sessionStorage", isNew) ||
    !readStorage("sessionStorage", tab)
  ) {
    writeStorage("sessionStorage", tab, `$tab-${randomId()}`);
  }
  writeStorage("sessionStorage", isNew, "1");
  window.addEventListener(
    "beforeunload",
    () => writeStorage("sessionStorage", isNew, null),
    { signal }
  );
  return readStorage("sessionStorage", tab);
};

/** The ID that an earlier page of this tab stored. */
export const readTab = (name: string) =>
  readStorage("sessionStorage", keysOf(name).tab);

export const forgetTab = (name: string) => {
  for (const key of Object.values(keysOf(name))) {
    writeStorage("sessionStorage", key, null);
  }
};
