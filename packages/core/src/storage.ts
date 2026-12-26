type Area = "localStorage" | "sessionStorage";

// Resolve the storage object inside the guard. Even accessing the getter can throw.
export const readStorage = (area: Area, key: string) => {
  try {
    return globalThis[area].getItem(key);
  } catch {
    return null;
  }
};

export const writeStorage = (area: Area, key: string, value: string | null) => {
  try {
    if (value === null) {
      globalThis[area].removeItem(key);
    } else {
      globalThis[area].setItem(key, value);
    }
    return true;
  } catch {
    return false;
  }
};
