export type SonarSeverity =
  | "blocker"
  | "critical"
  | "major"
  | "minor"
  | "info"
  | "unknown";

export interface SonarIssueLocation {
  line?: number | null;
  column?: number | null;
  method?: string | null;
  snippet?: string | null;
}

export interface SonarIssue {
  ruleId?: string | null;
  severity: SonarSeverity;
  message: string;
  location?: SonarIssueLocation | null;
  suggestedFix?: string | null;
  confidence: number;
}

export interface AppliedFix {
  issueIndex: number;
  summary: string;
}

export interface SkippedFix {
  issueIndex: number;
  reason: string;
}

export interface FixResult {
  fixedSource: string;
  appliedFixes: AppliedFix[];
  skippedFixes: SkippedFix[];
  warnings: string[];
}

export interface ReviewResponse {
  jobId: string;
  mode: "upload" | "path";
  issues: SonarIssue[];
  notes: string[];
  appliedFixes: AppliedFix[];
  skippedFixes: SkippedFix[];
  warnings: string[];
  diff: string;
  outputFileName: string;
  outputPath?: string;
  downloadUrl: string;
}

export interface SaveResponse {
  jobId: string;
  savedPath: string;
}

export interface ModelConfigPayload {
  baseURL: string;
  port: string;
  model: string;
}

export interface ModelConfigResponse extends ModelConfigPayload {
  hasApiKey: boolean;
}

export interface ModelConnectionResponse {
  ok: boolean;
  message: string;
  latencyMs: number;
}
