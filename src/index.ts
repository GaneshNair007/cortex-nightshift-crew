/**
 * Root configuration types and hash-chained audit ledgers for the CORTEX Night Shift Crew.
 */
export const VERSION = "1.0.0";

export interface CrewConfig {
  readonly targetRepoUrl: string;
  readonly targetSonarProjectKey: string;
  readonly selfSonarProjectKey: string;
  readonly maxPrsPerNight: number;
  readonly maxChangedLinesPerPr: number;
  readonly maxFilesPerPr: number;
  readonly maxRetriesPerIssue: number;
}

export * from "./event-ledger.js";
export * from "./effects-ledger.js";
export * from "./verify-log.js";
