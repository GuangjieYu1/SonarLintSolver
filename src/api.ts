import type {
  ModelConfigPayload,
  ModelConfigResponse,
  ModelConnectionResponse,
  ReviewResponse,
  SaveResponse
} from "../shared/types";

export interface PathReviewPayload {
  javaPath: string;
  screenshotPath: string;
  outputPath?: string;
}

export type ReviewStreamStage = "report-extraction" | "test-generation";

export interface ReviewStreamHandlers {
  onStatus?: (message: string) => void;
  onChunk?: (stage: ReviewStreamStage, chunk: string) => void;
}

export async function reviewUpload(javaFile: File, screenshotFile: File): Promise<ReviewResponse> {
  const formData = new FormData();
  formData.append("javaFile", javaFile);
  formData.append("screenshotFile", screenshotFile);

  return requestJson<ReviewResponse>("/api/review/upload", {
    method: "POST",
    body: formData
  });
}

export async function reviewUploadStream(
  javaFile: File,
  screenshotFile: File,
  handlers: ReviewStreamHandlers = {}
): Promise<ReviewResponse> {
  const formData = new FormData();
  formData.append("javaFile", javaFile);
  formData.append("screenshotFile", screenshotFile);

  return requestStreamedReview("/api/review/upload/stream", {
    method: "POST",
    body: formData
  }, handlers);
}

export async function reviewPath(payload: PathReviewPayload): Promise<ReviewResponse> {
  return requestJson<ReviewResponse>("/api/review/path", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function reviewPathStream(
  payload: PathReviewPayload,
  handlers: ReviewStreamHandlers = {}
): Promise<ReviewResponse> {
  return requestStreamedReview("/api/review/path/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }, handlers);
}

export async function saveJob(jobId: string): Promise<SaveResponse> {
  return requestJson<SaveResponse>(`/api/jobs/${jobId}/save`, {
    method: "POST"
  });
}

export async function getModelConfig(): Promise<ModelConfigResponse> {
  return requestJson<ModelConfigResponse>("/api/model-config", {
    method: "GET"
  });
}

export async function saveModelConfig(
  config: ModelConfigPayload
): Promise<ModelConfigResponse> {
  return requestJson<ModelConfigResponse>("/api/model-config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config)
  });
}

export async function testModelConfig(
  config: ModelConfigPayload
): Promise<ModelConnectionResponse> {
  return requestJson<ModelConnectionResponse>("/api/model-config/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config)
  });
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(await readError(response));
  }

  return (await response.json()) as T;
}

async function requestStreamedReview(
  url: string,
  init: RequestInit,
  handlers: ReviewStreamHandlers
): Promise<ReviewResponse> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  if (!response.body) {
    throw new Error("The browser did not provide a readable response stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalReview: ReviewResponse | null = null;

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });

    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const event = parseStreamLine(line);
      if (event.type === "status") {
        handlers.onStatus?.(event.message);
      } else if (event.type === "chunk") {
        handlers.onChunk?.(event.stage, event.chunk);
      } else if (event.type === "done") {
        finalReview = event.review;
      } else if (event.type === "error") {
        throw new Error(event.error);
      }
    }

    if (done) {
      break;
    }
  }

  if (buffer.trim()) {
    const event = parseStreamLine(buffer);
    if (event.type === "done") {
      finalReview = event.review;
    } else if (event.type === "error") {
      throw new Error(event.error);
    }
  }

  if (!finalReview) {
    throw new Error("The streamed review ended without a final result.");
  }

  return finalReview;
}

type ReviewStreamEvent =
  | { type: "status"; message: string }
  | { type: "chunk"; stage: ReviewStreamStage; chunk: string }
  | { type: "done"; review: ReviewResponse }
  | { type: "error"; error: string };

function parseStreamLine(line: string): ReviewStreamEvent {
  return JSON.parse(line) as ReviewStreamEvent;
}

async function readError(response: Response): Promise<string> {
  const fallback = `${response.status} ${response.statusText}`;

  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? fallback;
  } catch {
    return fallback;
  }
}
