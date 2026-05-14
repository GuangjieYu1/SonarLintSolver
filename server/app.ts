import express from "express";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import path from "node:path";
import { existsSync } from "node:fs";
import { getServerConfig } from "./config.js";
import { AppError, errorHandler } from "./errors.js";
import {
  MAX_SCREENSHOT_BYTES,
  readJavaFile,
  readScreenshotAsDataUrl,
  resolveOutputPath,
  screenshotBufferToDataUrl,
  validateJavaBuffer,
  writeFixedFile
} from "./fileUtils.js";
import { JobStore, serializeJob } from "./jobs.js";
import { OpenAIReviewClient } from "./openaiReviewClient.js";
import { PathReviewRequestSchema } from "./schemas.js";
import type { ReviewClient } from "./reviewClient.js";
import { reviewJavaSource } from "./reviewService.js";

interface CreateAppOptions {
  reviewClient?: ReviewClient;
  jobStore?: JobStore;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_SCREENSHOT_BYTES
  }
});

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const jobStore = options.jobStore ?? new JobStore();
  let defaultReviewClient: ReviewClient | null = options.reviewClient ?? null;

  app.use(express.json({ limit: "64kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post(
    "/api/review/upload",
    upload.fields([
      { name: "javaFile", maxCount: 1 },
      { name: "screenshotFile", maxCount: 1 }
    ]),
    asyncHandler(async (req, res) => {
      const files = req.files as Record<string, Express.Multer.File[] | undefined> | undefined;
      const javaFile = files?.javaFile?.[0];
      const screenshotFile = files?.screenshotFile?.[0];

      if (!javaFile || !screenshotFile) {
        throw new AppError(400, "Both javaFile and screenshotFile are required.");
      }

      const javaSource = validateJavaBuffer(javaFile.buffer, javaFile.originalname);
      const screenshotDataUrl = screenshotBufferToDataUrl(screenshotFile.buffer, screenshotFile.originalname);
      const review = await reviewJavaSource(
        {
          javaSource,
          screenshotDataUrl,
          originalFileName: path.basename(javaFile.originalname)
        },
        getReviewClient()
      );
      const job = jobStore.create({
        mode: "upload",
        fixedSource: review.fixedSource,
        issues: review.issues,
        notes: review.notes,
        appliedFixes: review.appliedFixes,
        skippedFixes: review.skippedFixes,
        warnings: review.warnings,
        diff: review.diff,
        outputFileName: review.outputFileName
      });

      res.json(serializeJob(job));
    })
  );

  app.post(
    "/api/review/path",
    asyncHandler(async (req, res) => {
      const body = PathReviewRequestSchema.parse(req.body);
      const outputPath = resolveOutputPath(body.javaPath, body.outputPath);
      const [{ source: javaSource, fileName }, screenshotDataUrl] = await Promise.all([
        readJavaFile(body.javaPath),
        readScreenshotAsDataUrl(body.screenshotPath)
      ]);
      const review = await reviewJavaSource(
        {
          javaSource,
          screenshotDataUrl,
          originalFileName: fileName,
          outputFileName: path.basename(outputPath)
        },
        getReviewClient()
      );
      const job = jobStore.create({
        mode: "path",
        sourcePath: path.resolve(body.javaPath),
        outputPath,
        fixedSource: review.fixedSource,
        issues: review.issues,
        notes: review.notes,
        appliedFixes: review.appliedFixes,
        skippedFixes: review.skippedFixes,
        warnings: review.warnings,
        diff: review.diff,
        outputFileName: review.outputFileName
      });

      res.json(serializeJob(job));
    })
  );

  app.post(
    "/api/jobs/:jobId/save",
    asyncHandler(async (req, res) => {
      const job = jobStore.get(readRouteParam(req.params.jobId, "jobId"));
      if (job.mode !== "path" || !job.outputPath) {
        throw new AppError(400, "Only path-mode jobs can be saved to a local output path.");
      }

      const savedPath = await writeFixedFile({
        outputPath: job.outputPath,
        sourcePath: job.sourcePath,
        fixedSource: job.fixedSource
      });
      jobStore.markSaved(job.jobId, savedPath);

      res.json({ jobId: job.jobId, savedPath });
    })
  );

  app.get(
    "/api/jobs/:jobId/download",
    asyncHandler(async (req, res) => {
      const job = jobStore.get(readRouteParam(req.params.jobId, "jobId"));
      res.setHeader("Content-Type", "text/x-java-source; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${encodeURIComponent(job.outputFileName)}"`
      );
      res.send(job.fixedSource);
    })
  );

  const distPath = path.resolve(process.cwd(), "dist");
  if (existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.use(errorHandler);
  return app;

  function getReviewClient(): ReviewClient {
    if (defaultReviewClient) {
      return defaultReviewClient;
    }

    const config = getServerConfig();
    defaultReviewClient = new OpenAIReviewClient({
      apiKey: config.llmApiKey ?? "",
      baseURL: config.llmBaseUrl,
      model: config.llmModel
    });
    return defaultReviewClient;
  }
}

function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function readRouteParam(value: string | string[] | undefined, name: string): string {
  if (typeof value === "string" && value.trim()) {
    return value;
  }

  throw new AppError(400, `Missing route parameter: ${name}`);
}
