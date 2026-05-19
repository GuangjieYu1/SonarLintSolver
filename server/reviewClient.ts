import type { SonarIssue } from "../shared/types.js";
import type { ReviewAttachment } from "./fileUtils.js";
import type { ExtractedIssues, FixResult } from "./schemas.js";

export interface ExtractIssuesInput {
  javaSource: string;
  reviewAttachment: ReviewAttachment;
  onChunk?: (chunk: string) => void;
}

export interface FixSourceInput {
  javaSource: string;
  issues: SonarIssue[];
  onChunk?: (chunk: string) => void;
}

export interface ReviewClient {
  extractIssues(input: ExtractIssuesInput): Promise<ExtractedIssues>;
  fixSource(input: FixSourceInput): Promise<FixResult>;
}
