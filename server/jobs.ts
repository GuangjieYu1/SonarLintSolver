import { randomUUID } from "node:crypto";
import type { ReviewResponse } from "../shared/types.js";
import { AppError } from "./errors.js";

export interface CreateJobInput {
  mode: "upload" | "path";
  sourcePath?: string;
  outputPath?: string;
  outputFileName: string;
  fixedSource: string;
  issues: ReviewResponse["issues"];
  notes: string[];
  appliedFixes: ReviewResponse["appliedFixes"];
  skippedFixes: ReviewResponse["skippedFixes"];
  warnings: string[];
  diff: string;
}

export interface ReviewJob extends ReviewResponse {
  sourcePath?: string;
  fixedSource: string;
  createdAt: number;
  savedPath?: string;
}

export class JobStore {
  private readonly jobs = new Map<string, ReviewJob>();
  private readonly ttlMs: number;

  constructor(ttlMs = 60 * 60 * 1000) {
    this.ttlMs = ttlMs;
  }

  create(input: CreateJobInput): ReviewJob {
    this.cleanup();

    const jobId = randomUUID();
    const job: ReviewJob = {
      jobId,
      mode: input.mode,
      sourcePath: input.sourcePath,
      outputPath: input.outputPath,
      outputFileName: input.outputFileName,
      fixedSource: input.fixedSource,
      issues: input.issues,
      notes: input.notes,
      appliedFixes: input.appliedFixes,
      skippedFixes: input.skippedFixes,
      warnings: input.warnings,
      diff: input.diff,
      downloadUrl: `/api/jobs/${jobId}/download`,
      createdAt: Date.now()
    };

    this.jobs.set(jobId, job);
    return job;
  }

  get(jobId: string): ReviewJob {
    this.cleanup();
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new AppError(404, "Job not found or expired.");
    }

    return job;
  }

  markSaved(jobId: string, savedPath: string): ReviewJob {
    const job = this.get(jobId);
    job.savedPath = savedPath;
    return job;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [jobId, job] of this.jobs) {
      if (now - job.createdAt > this.ttlMs) {
        this.jobs.delete(jobId);
      }
    }
  }
}

export function serializeJob(job: ReviewJob): ReviewResponse {
  return {
    jobId: job.jobId,
    mode: job.mode,
    issues: job.issues,
    notes: job.notes,
    appliedFixes: job.appliedFixes,
    skippedFixes: job.skippedFixes,
    warnings: job.warnings,
    diff: job.diff,
    outputFileName: job.outputFileName,
    outputPath: job.outputPath,
    downloadUrl: job.downloadUrl
  };
}
