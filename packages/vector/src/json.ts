export type Json =
  | Json[]
  | JsonObject
  | boolean
  | number
  | string
  | null
  | undefined;
export interface JsonObject {
  [key: string]: Json;
}

export const isText = (value: Json): value is string => value === String(value);
export const text = (value: Json) => (isText(value) && value ? value : null);
export const isObject = (value: Json): value is JsonObject =>
  value instanceof Object && !Array.isArray(value);

export const parseObject = (raw: string | null): JsonObject => {
  try {
    const value: Json = JSON.parse(raw ?? "null");
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
};
