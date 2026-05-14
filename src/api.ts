import type { ReviewResponse, SaveResponse } from "../shared/types";

export interface PathReviewPayload {
  javaPath: string;
  screenshotPath: string;
  outputPath?: string;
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

export async function reviewPath(payload: PathReviewPayload): Promise<ReviewResponse> {
  return requestJson<ReviewResponse>("/api/review/path", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function saveJob(jobId: string): Promise<SaveResponse> {
  return requestJson<SaveResponse>(`/api/jobs/${jobId}/save`, {
    method: "POST"
  });
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(await readError(response));
  }

  return (await response.json()) as T;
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
