import express from "express";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import path from "node:path";
import { existsSync } from "node:fs";
import OpenAI from "openai";
import { getServerConfig, type ServerConfig } from "./config.js";
import { AppError, errorHandler } from "./errors.js";
import {
  MAX_REVIEW_ATTACHMENT_BYTES,
  readJavaFile,
  readReviewAttachment,
  resolveOutputPath,
  reviewAttachmentBufferToInput,
  validateJavaBuffer,
  writeFixedFile
} from "./fileUtils.js";
import { JobStore, serializeJob } from "./jobs.js";
import { OpenAIReviewClient } from "./openaiReviewClient.js";
import { PathReviewRequestSchema } from "./schemas.js";
import type { ReviewClient } from "./reviewClient.js";
import { reviewJavaSource } from "./reviewService.js";
import type { ModelConfigPayload, ModelConfigResponse, ModelConnectionResponse } from "../shared/types.js";

interface CreateAppOptions {
  reviewClient?: ReviewClient;
  jobStore?: JobStore;
}

interface RuntimeModelConfig extends ModelConfigPayload {}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_REVIEW_ATTACHMENT_BYTES
  }
});

const MODEL_TEST_TIMEOUT_MS = 20_000;

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const serverConfig = getServerConfig();
  const jobStore = options.jobStore ?? new JobStore();
  const injectedReviewClient = options.reviewClient ?? null;
  let defaultReviewClient: ReviewClient | null = null;
  let modelConfig = createRuntimeModelConfig(serverConfig);

  app.use(express.json({ limit: "64kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/model-config", (_req, res) => {
    res.json(toPublicModelConfig(modelConfig, serverConfig));
  });

  app.post(
    "/api/model-config",
    asyncHandler(async (req, res) => {
      modelConfig = parseModelConfigPayload(req.body, modelConfig);
      defaultReviewClient = null;
      res.json(toPublicModelConfig(modelConfig, serverConfig));
    })
  );

  app.post(
    "/api/model-config/test",
    asyncHandler(async (req, res) => {
      const draftConfig = parseModelConfigPayload(req.body, modelConfig);
      const result = await testModelConnection(serverConfig, draftConfig);
      res.json(result);
    })
  );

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
      const reviewAttachment = await reviewAttachmentBufferToInput(
        screenshotFile.buffer,
        screenshotFile.originalname
      );
      const review = await reviewJavaSource(
        {
          javaSource,
          reviewAttachment,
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
    "/api/review/upload/stream",
    upload.fields([
      { name: "javaFile", maxCount: 1 },
      { name: "screenshotFile", maxCount: 1 }
    ]),
    asyncHandler(async (req, res) => {
      prepareStreamResponse(res);
      await streamUploadReview(req, res);
    })
  );

  app.post(
    "/api/review/path",
    asyncHandler(async (req, res) => {
      const body = PathReviewRequestSchema.parse(req.body);
      const outputPath = resolveOutputPath(body.javaPath, body.outputPath);
      const [{ source: javaSource, fileName }, reviewAttachment] = await Promise.all([
        readJavaFile(body.javaPath),
        readReviewAttachment(body.screenshotPath)
      ]);
      const review = await reviewJavaSource(
        {
          javaSource,
          reviewAttachment,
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
    "/api/review/path/stream",
    asyncHandler(async (req, res) => {
      prepareStreamResponse(res);
      await streamPathReview(req, res);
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
    if (injectedReviewClient) {
      return injectedReviewClient;
    }

    if (defaultReviewClient) {
      return defaultReviewClient;
    }

    defaultReviewClient = new OpenAIReviewClient({
      apiKey: serverConfig.llmApiKey ?? "",
      baseURL: effectiveBaseURL(modelConfig),
      model: modelConfig.model
    });
    return defaultReviewClient;
  }

  async function streamUploadReview(req: Request, res: Response) {
    const send = createStreamSender(res);
    let stopHeartbeat: () => void = () => {};

    try {
      const files = req.files as Record<string, Express.Multer.File[] | undefined> | undefined;
      const javaFile = files?.javaFile?.[0];
      const screenshotFile = files?.screenshotFile?.[0];

      if (!javaFile || !screenshotFile) {
        throw new AppError(400, "Both javaFile and screenshotFile are required.");
      }

      send({ type: "status", message: "正在读取上传文件..." });
      const javaSource = validateJavaBuffer(javaFile.buffer, javaFile.originalname);
      const reviewAttachment = await reviewAttachmentBufferToInput(
        screenshotFile.buffer,
        screenshotFile.originalname
      );
      stopHeartbeat = startStreamHeartbeat(send);
      const review = await reviewJavaSource(
        {
          javaSource,
          reviewAttachment,
          originalFileName: path.basename(javaFile.originalname),
          onStatus: (message) => send({ type: "status", message }),
          onChunk: (stage, chunk) => send({ type: "chunk", stage, chunk })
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

      send({ type: "done", review: serializeJob(job) });
    } catch (error) {
      send({ type: "error", error: streamErrorMessage(error) });
    } finally {
      stopHeartbeat();
      res.end();
    }
  }

  async function streamPathReview(req: Request, res: Response) {
    const send = createStreamSender(res);
    let stopHeartbeat: () => void = () => {};

    try {
      const body = PathReviewRequestSchema.parse(req.body);
      const outputPath = resolveOutputPath(body.javaPath, body.outputPath);
      send({ type: "status", message: "正在读取本机文件..." });
      const [{ source: javaSource, fileName }, reviewAttachment] = await Promise.all([
        readJavaFile(body.javaPath),
        readReviewAttachment(body.screenshotPath)
      ]);
      stopHeartbeat = startStreamHeartbeat(send);
      const review = await reviewJavaSource(
        {
          javaSource,
          reviewAttachment,
          originalFileName: fileName,
          outputFileName: path.basename(outputPath),
          onStatus: (message) => send({ type: "status", message }),
          onChunk: (stage, chunk) => send({ type: "chunk", stage, chunk })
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

      send({ type: "done", review: serializeJob(job) });
    } catch (error) {
      send({ type: "error", error: streamErrorMessage(error) });
    } finally {
      stopHeartbeat();
      res.end();
    }
  }
}

function createRuntimeModelConfig(config: ServerConfig): RuntimeModelConfig {
  const endpoint = normalizeModelEndpoint(config.llmBaseUrl ?? "https://api.deepseek.com", "");
  return {
    ...endpoint,
    model: config.llmModel
  };
}

function toPublicModelConfig(
  config: RuntimeModelConfig,
  serverConfig: ServerConfig
): ModelConfigResponse {
  return {
    ...config,
    hasApiKey: Boolean(serverConfig.llmApiKey)
  };
}

function parseModelConfigPayload(
  body: unknown,
  fallback: RuntimeModelConfig
): RuntimeModelConfig {
  if (!body || typeof body !== "object") {
    throw new AppError(400, "模型配置请求体必须是 JSON 对象。");
  }

  const values = body as Record<string, unknown>;
  const baseURL = readConfigString(values, "baseURL", fallback.baseURL);
  const port = readConfigString(values, "port", fallback.port);
  const model = readConfigString(values, "model", fallback.model);

  if (!baseURL) {
    throw new AppError(400, "模型地址不能为空。");
  }
  if (!model) {
    throw new AppError(400, "模型 model 不能为空。");
  }

  return {
    ...normalizeModelEndpoint(baseURL, port),
    model
  };
}

function readConfigString(
  values: Record<string, unknown>,
  field: keyof ModelConfigPayload,
  fallback: string
): string {
  const value = values[field];
  if (value === undefined || value === null) {
    return fallback.trim();
  }
  if (typeof value !== "string") {
    throw new AppError(400, `${field} 必须是字符串。`);
  }
  return value.trim();
}

function normalizeModelEndpoint(baseURL: string, port: string): Pick<RuntimeModelConfig, "baseURL" | "port"> {
  let url: URL;
  try {
    url = new URL(baseURL.trim());
  } catch {
    throw new AppError(400, "模型地址必须是完整 URL，例如 https://api.deepseek.com。");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AppError(400, "模型地址只支持 http 或 https。");
  }

  const normalizedPort = normalizePort(port || url.port);
  url.port = "";
  const displayBaseURL = trimTrailingSlash(url.toString());

  return {
    baseURL: displayBaseURL,
    port: normalizedPort
  };
}

function normalizePort(port: string): string {
  const trimmed = port.trim();
  if (!trimmed) {
    return "";
  }
  if (!/^\d{1,5}$/.test(trimmed)) {
    throw new AppError(400, "Port 必须是 1 到 65535 之间的数字。");
  }

  const numericPort = Number.parseInt(trimmed, 10);
  if (numericPort < 1 || numericPort > 65535) {
    throw new AppError(400, "Port 必须是 1 到 65535 之间的数字。");
  }
  return String(numericPort);
}

function effectiveBaseURL(config: RuntimeModelConfig): string {
  const url = new URL(config.baseURL);
  if (config.port) {
    url.port = config.port;
  }
  return trimTrailingSlash(url.toString());
}

function trimTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}

async function testModelConnection(
  serverConfig: ServerConfig,
  modelConfig: RuntimeModelConfig
): Promise<ModelConnectionResponse> {
  if (!serverConfig.llmApiKey) {
    throw new AppError(500, "LLM_API_KEY, DEEPSEEK_API_KEY, or OPENAI_API_KEY is not configured.");
  }

  const startedAt = Date.now();
  const client = new OpenAI({
    apiKey: serverConfig.llmApiKey,
    baseURL: effectiveBaseURL(modelConfig),
    timeout: MODEL_TEST_TIMEOUT_MS,
    maxRetries: 0
  });

  try {
    const completion = await client.chat.completions.create({
      model: modelConfig.model,
      messages: [{ role: "user", content: "Reply with exactly OK." }],
      max_tokens: 16,
      temperature: 0
    });
    const content = completion.choices[0]?.message?.content?.trim();
    if (!content) {
      throw new AppError(502, "模型连接成功，但返回了空响应。");
    }

    return {
      ok: true,
      message: `模型已响应：${content.slice(0, 80)}`,
      latencyMs: Date.now() - startedAt
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "未知错误";
    throw new AppError(502, `模型连接失败：${message}`);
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

function prepareStreamResponse(res: Response) {
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
}

function createStreamSender(res: Response) {
  return (event: Record<string, unknown>) => {
    res.write(`${JSON.stringify(event)}\n`);
  };
}

function streamErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected server error.";
}

function startStreamHeartbeat(send: (event: Record<string, unknown>) => void): () => void {
  const startedAt = Date.now();
  const timer = setInterval(() => {
    const elapsedSeconds = Math.round((Date.now() - startedAt) / 1000);
    send({
      type: "status",
      message: `仍在等待模型响应，已等待 ${elapsedSeconds} 秒；90 秒没有任何模型输出会主动中断。`
    });
  }, 15_000);

  return () => clearInterval(timer);
}
