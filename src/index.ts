/**
 * Root configuration types for the CORTEX Night Shift Crew (TypeScript / Omega).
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
