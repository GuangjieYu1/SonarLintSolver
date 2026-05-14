import type { SonarIssue } from "../shared/types.js";
import type { ExtractedIssues, FixResult } from "./schemas.js";

export interface ExtractIssuesInput {
  javaSource: string;
  screenshotDataUrl: string;
}

export interface FixSourceInput {
  javaSource: string;
  issues: SonarIssue[];
}

export interface ReviewClient {
  extractIssues(input: ExtractIssuesInput): Promise<ExtractedIssues>;
  fixSource(input: FixSourceInput): Promise<FixResult>;
}
