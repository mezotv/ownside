import type { Fields } from "./values.js";

/** Sends one video event for a named player integration. */
export type VideoTracker = (
  event: string,
  properties: Fields,
  player: string
) => void;

export interface VideoDetails {
  content: Fields;
  playback: Fields;
}

export const readJson = async (address: string, init?: RequestInit) => {
  const response = await fetch(address, init);
  if (!response.ok) {
    throw new Error(`The video service answered with ${response.status}`);
  }
  const body: Fields = await response.json();
  return body;
};
export const report = (error: Error) =>
  console.error("Video details failed", error);
