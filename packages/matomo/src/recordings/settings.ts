import type { Label } from "../types.js";

type Switch = boolean | number | string | null;
/** One heatmap or session recording that an account set up. */
export interface RecordingSettings {
  /** Record only visitors who click and scroll. */
  activity?: Switch;
  /** Wait for captureInitialDom before taking the page for a heatmap. */
  capture_manually?: Switch;
  consent_required?: Switch;
  /** Matomo still needs the page itself for this heatmap. */
  getdom?: Switch;
  id: Label;
  /** Record what visitors type, except in masked fields. */
  keystrokes?: Switch;
  /** Record only visitors who stay for this many seconds. */
  min_time?: Label;
  /** The share of visitors to record, in percent. */
  sample_rate?: Label;
}
export interface PageSettings {
  consent_required?: Switch;
  heatmap?: RecordingSettings;
  heatmaps?: RecordingSettings[];
  session?: RecordingSettings;
  sessions?: RecordingSettings[];
}
/** The server's answer names the tracker that asked. */
export interface AssignedSettings extends PageSettings {
  idsite: Label;
  trackerid: string;
}

export const needsConsent = (entries: RecordingSettings[] = []) =>
  entries
    .filter((entry) => entry.consent_required)
    .map(({ id }) => Math.trunc(Number(id)));
export const withoutConsent = (entries: RecordingSettings[] = []) =>
  entries.filter((entry) => !entry.consent_required);

/** Read the settings from the script that Matomo sends, without running it. */
export const parseSettings = (script: string) => {
  const start = script.indexOf("{");
  const end = script.lastIndexOf("}");
  if (start === -1 || end < start) {
    return;
  }
  // SAFETY: Matomo writes these settings, and every use checks the members it needs.
  return JSON.parse(script.slice(start, end + 1)) as AssignedSettings;
};
