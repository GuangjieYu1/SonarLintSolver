import OpenAI from "openai";
import { AppError } from "./errors.js";
import type { ReviewClient, ExtractIssuesInput, FixSourceInput } from "./reviewClient.js";
import {
  ExtractedIssuesSchema,
  FixResultSchema,
  type ExtractedIssues,
  fixResultJsonSchema,
  issueExtractionJsonSchema
} from "./schemas.js";

interface OpenAIReviewClientOptions {
  apiKey: string;
  baseURL?: string;
  model: string;
}

const MODEL_REQUEST_TIMEOUT_MS = 90_000;
const MAX_EXTRACTION_SOURCE_CHARS = 6_000;

export class OpenAIReviewClient implements ReviewClient {
  private readonly client: OpenAI;
  private readonly useChatCompletions: boolean;
  private readonly model: string;

  constructor(options: OpenAIReviewClientOptions) {
    if (!options.apiKey) {
      throw new AppError(500, "LLM_API_KEY, DEEPSEEK_API_KEY, or OPENAI_API_KEY is not configured.");
    }

    this.client = new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.baseURL,
      timeout: MODEL_REQUEST_TIMEOUT_MS,
      maxRetries: 0
    });
    this.model = options.model;
    this.useChatCompletions = isChatCompletionsModel(options.model, options.baseURL);
  }

  async extractIssues(input: ExtractIssuesInput) {
    if (this.useChatCompletions) {
      return this.extractIssuesWithChatCompletions(input);
    }

    const request: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
      model: this.model,
      input: [
        {
          role: "system",
          content:
            "You extract visible SonarLint or Sonar report items that can guide Java unit tests from screenshots or PDF exports. Red vertical gutter markers mean uncovered lines. Return only JSON that matches the schema. Do not invent report items that are not visible."
        },
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: [
                `Read the attached SonarLint/Sonar report ${input.reviewAttachment.kind === "pdf" ? "PDF" : "screenshot"}.`,
                "Extract only report items, rules, uncovered lines, or methods that appear to target the provided Java class.",
                "Red vertical bars in the code gutter indicate uncovered code and should be extracted as coverage:uncovered-line.",
                "If a field is not visible, use null or unknown as appropriate.",
                "Use confidence from 0 to 1 based on attachment readability.",
                ...pdfTextBlock(input.reviewAttachment),
                "Java source summary for matching the target class:",
                "```java",
                javaSourceForIssueExtraction(input.javaSource),
                "```"
              ].join("\n")
            },
            ...createResponsesAttachmentParts(input.reviewAttachment)
          ]
        }
      ],
      text: {
        format: {
          type: "json_schema",
          name: "sonarlint_issues",
          strict: true,
          schema: issueExtractionJsonSchema
        }
      }
    };

    if (input.onChunk) {
      const streamRequest: OpenAI.Responses.ResponseCreateParamsStreaming = { ...request, stream: true };
      const controller = new AbortController();
      const outputText = await streamResponsesOutput(
        await createModelStream(
          (signal) => this.client.responses.create(streamRequest, { signal }),
          controller,
          "issue extraction"
        ),
        input.onChunk,
        controller,
        "issue extraction"
      );
      return parseExtractedIssuesOutput(outputText);
    }

    const response = await this.client.responses.create(request);

    return parseExtractedIssuesOutput(response.output_text);
  }

  async fixSource(input: FixSourceInput) {
    if (this.useChatCompletions) {
      return this.fixSourceWithChatCompletions(input);
    }

    const request: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
      model: this.model,
      input: [
        {
          role: "system",
          content: [
            "You generate a Java unit test file for one production Java source file.",
            "Return only JSON that matches the schema.",
            "The fixedSource field must contain the complete Java test file, not a patch and not Markdown.",
            "Create tests that cover the supplied uncovered lines or methods.",
            "Skip uncertain cases instead of guessing impossible setup.",
            "Use the same package as the production source when a package exists.",
            "Prefer JUnit 5 and Mockito only when mocking is necessary.",
            "Do not modify production code."
          ].join(" ")
        },
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: [
                "SonarLint report items JSON:",
                JSON.stringify(input.issues, null, 2),
                "",
                "Production Java source:",
                "```java",
                input.javaSource,
                "```"
              ].join("\n")
            }
          ]
        }
      ],
      text: {
        format: {
          type: "json_schema",
          name: "java_fix_result",
          strict: true,
          schema: fixResultJsonSchema
        }
      }
    };

    if (input.onChunk) {
      const streamRequest: OpenAI.Responses.ResponseCreateParamsStreaming = { ...request, stream: true };
      const controller = new AbortController();
      const outputText = await streamResponsesOutput(
        await createModelStream(
          (signal) => this.client.responses.create(streamRequest, { signal }),
          controller,
          "source fixing"
        ),
        input.onChunk,
        controller,
        "source fixing"
      );
      return FixResultSchema.parse(parseOutputJson(outputText, "source fixing"));
    }

    const response = await this.client.responses.create(request);

    return FixResultSchema.parse(parseOutputJson(response.output_text, "source fixing"));
  }

  private async extractIssuesWithChatCompletions(input: ExtractIssuesInput) {
    const request: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
      model: this.model,
      messages: [
        {
          role: "system",
          content: [
            "You extract visible SonarLint or Sonar report items that can guide Java unit tests from screenshots or PDF text exports.",
            "Red vertical gutter markers mean uncovered lines.",
            "Return json only. Do not return Markdown.",
            "Do not invent uncovered lines that are not visible.",
            "The json object must have this shape:",
            JSON.stringify(issueExtractionExample)
          ].join("\n")
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: [
                `Read the ${input.reviewAttachment.kind === "pdf" ? "SonarLint/Sonar report PDF text below" : "attached SonarLint/Sonar report screenshot"}.`,
                "Extract only report items, rules, uncovered lines, or methods that appear to target the provided Java class.",
                "Red vertical bars in the code gutter indicate uncovered code and should be extracted as coverage:uncovered-line.",
                "If a field is not visible, use null or unknown as appropriate.",
                "Use confidence from 0 to 1 based on attachment readability.",
                "Return valid json.",
                ...pdfTextBlock(input.reviewAttachment),
                "Java source summary for matching the target class:",
                "```java",
                javaSourceForIssueExtraction(input.javaSource),
                "```"
              ].join("\n")
            },
            ...createChatAttachmentParts(input.reviewAttachment)
          ]
        }
      ],
      response_format: { type: "json_object" },
      max_tokens: 4000
    };

    if (input.onChunk) {
      const streamRequest: OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming = {
        ...request,
        stream: true
      };
      const controller = new AbortController();
      const outputText = await streamChatCompletionOutput(
        await createModelStream(
          (signal) => this.client.chat.completions.create(streamRequest, { signal }),
          controller,
          "issue extraction"
        ),
        input.onChunk,
        controller,
        "issue extraction"
      );
      return parseExtractedIssuesOutput(outputText);
    }

    const completion = await this.client.chat.completions.create(request);

    return parseExtractedIssuesOutput(readChatCompletionContent(completion, "issue extraction"));
  }

  private async fixSourceWithChatCompletions(input: FixSourceInput) {
    const request: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
      model: this.model,
      messages: [
        {
          role: "system",
          content: [
            "You generate a Java unit test file for one production Java source file.",
            "Return json only. Do not return Markdown.",
            "The fixedSource field must contain the complete Java test file, not a patch.",
            "Create tests that cover the supplied uncovered lines or methods.",
            "Skip uncertain cases instead of guessing impossible setup.",
            "Use the same package as the production source when a package exists.",
            "Prefer JUnit 5 and Mockito only when mocking is necessary.",
            "Do not modify production code.",
            "The json object must have this shape:",
            JSON.stringify(fixResultExample)
          ].join("\n")
        },
        {
          role: "user",
          content: [
            "SonarLint report items JSON:",
            JSON.stringify(input.issues, null, 2),
            "",
            "Production Java source:",
            "```java",
            input.javaSource,
            "```",
            "",
            "Return valid json."
          ].join("\n")
        }
      ],
      response_format: { type: "json_object" },
      max_tokens: 24000
    };

    if (input.onChunk) {
      const streamRequest: OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming = {
        ...request,
        stream: true
      };
      const controller = new AbortController();
      const outputText = await streamChatCompletionOutput(
        await createModelStream(
          (signal) => this.client.chat.completions.create(streamRequest, { signal }),
          controller,
          "source fixing"
        ),
        input.onChunk,
        controller,
        "source fixing"
      );
      return FixResultSchema.parse(parseOutputJson(outputText, "source fixing"));
    }

    const completion = await this.client.chat.completions.create(request);

    return FixResultSchema.parse(
      parseOutputJson(readChatCompletionContent(completion, "source fixing"), "source fixing")
    );
  }
}

function createResponsesAttachmentParts(input: ExtractIssuesInput["reviewAttachment"]) {
  if (input.kind === "pdf") {
    return [];
  }

  return [
    {
      type: "input_image" as const,
      image_url: input.dataUrl,
      detail: "high" as const
    }
  ];
}

function createChatAttachmentParts(input: ExtractIssuesInput["reviewAttachment"]) {
  if (input.kind === "pdf") {
    return [];
  }

  return [
    {
      type: "image_url" as const,
      image_url: {
        url: input.dataUrl
      }
    }
  ];
}

async function streamResponsesOutput(
  stream: AsyncIterable<OpenAI.Responses.ResponseStreamEvent>,
  onChunk: (chunk: string) => void,
  controller: AbortController,
  stage: string
): Promise<string> {
  let outputText = "";
  const iterator = stream[Symbol.asyncIterator]();

  while (true) {
    const next = await readNextStreamEvent(iterator, controller, stage);
    if (next.done) {
      break;
    }
    const event = next.value;
    if (event.type === "response.output_text.delta") {
      outputText += event.delta;
      onChunk(event.delta);
    }
  }
  return outputText;
}

async function streamChatCompletionOutput(
  stream: AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>,
  onChunk: (chunk: string) => void,
  controller: AbortController,
  stage: string
): Promise<string> {
  let outputText = "";
  const iterator = stream[Symbol.asyncIterator]();

  while (true) {
    const next = await readNextStreamEvent(iterator, controller, stage);
    if (next.done) {
      break;
    }
    const event = next.value;
    const content = event.choices[0]?.delta?.content;
    if (typeof content === "string" && content) {
      outputText += content;
      onChunk(content);
    }
  }
  return outputText;
}

async function createModelStream<T>(
  create: (signal: AbortSignal) => Promise<T>,
  controller: AbortController,
  stage: string
): Promise<T> {
  return withModelTimeout(create(controller.signal), controller, stage);
}

async function readNextStreamEvent<T>(
  iterator: AsyncIterator<T>,
  controller: AbortController,
  stage: string
): Promise<IteratorResult<T>> {
  return withModelTimeout(iterator.next(), controller, stage);
}

async function withModelTimeout<T>(
  operation: Promise<T>,
  controller: AbortController,
  stage: string
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(
        new AppError(
          504,
          `The model did not return data during ${stage} within ${MODEL_REQUEST_TIMEOUT_MS / 1000} seconds.`
        )
      );
    }, MODEL_REQUEST_TIMEOUT_MS);
  });

  try {
    return await Promise.race([operation, timeoutPromise]);
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw new AppError(
        504,
        `The model request was aborted during ${stage} after ${MODEL_REQUEST_TIMEOUT_MS / 1000} seconds.`
      );
    }
    throw error;
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

function pdfTextBlock(input: ExtractIssuesInput["reviewAttachment"]): string[] {
  if (input.kind !== "pdf") {
    return [];
  }

  return [
    "",
    `SonarLint/Sonar report PDF file: ${input.fileName}`,
    "Extracted PDF text:",
    input.text,
    ""
  ];
}

function javaSourceForIssueExtraction(source: string): string {
  if (source.length <= MAX_EXTRACTION_SOURCE_CHARS) {
    return source;
  }

  const lines = source.split(/\r?\n/);
  const selected = new Map<number, string>();
  const interestingLinePattern =
    /^\s*(package\s+|import\s+|@|(?:public|private|protected|static|final|abstract|synchronized|native|strictfp|\s)+.*\b(?:class|interface|enum|record)\b|(?:public|private|protected|static|final|abstract|synchronized|\s)+.*\w+\s*\([^;]*\)\s*(?:throws\b.*)?\{?\s*$)/;

  for (let index = 0; index < Math.min(lines.length, 80); index += 1) {
    selected.set(index + 1, lines[index]);
  }
  lines.forEach((line, index) => {
    if (interestingLinePattern.test(line)) {
      selected.set(index + 1, line);
    }
  });

  let summary = [
    `Original Java source has ${lines.length} lines and ${source.length} characters.`,
    "Only key declaration lines are included here to keep issue extraction fast.",
    ""
  ].join("\n");

  for (const [lineNumber, line] of selected) {
    const nextLine = `${lineNumber}: ${line}\n`;
    if (summary.length + nextLine.length > MAX_EXTRACTION_SOURCE_CHARS) {
      break;
    }
    summary += nextLine;
  }

  return summary;
}

function parseExtractedIssuesOutput(outputText: string): ExtractedIssues {
  try {
    return ExtractedIssuesSchema.parse(parseOutputJson(outputText, "issue extraction"));
  } catch (error) {
    const salvaged = salvageIssuesFromText(outputText);
    if (salvaged.issues.length > 0) {
      return ExtractedIssuesSchema.parse(salvaged);
    }
    const coverageSalvaged = salvageCoverageGapsFromText(outputText);
    if (coverageSalvaged.issues.length > 0) {
      return ExtractedIssuesSchema.parse(coverageSalvaged);
    }
    throw error;
  }
}

function parseOutputJson(outputText: string, stage: string) {
  if (!outputText) {
    throw new AppError(502, `The model returned an empty response during ${stage}.`);
  }

  for (const candidate of jsonCandidates(outputText)) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next candidate.
    }
  }

  throw new AppError(502, `The model returned invalid JSON during ${stage}.`);
}

function jsonCandidates(outputText: string): string[] {
  const trimmed = outputText.trim();
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const balanced = extractBalancedJsonObject(withoutFence);

  return [trimmed, withoutFence, balanced].filter(
    (candidate, index, candidates): candidate is string =>
      Boolean(candidate) && candidates.indexOf(candidate) === index
  );
}

function extractBalancedJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === "\"") {
        inString = false;
      }
      continue;
    }

    if (char === "\"") {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }

  return null;
}

function salvageIssuesFromText(outputText: string): ExtractedIssues {
  const issues: ExtractedIssues["issues"] = [];
  const rulePattern = /"ruleId"\s*:\s*"([^"]+)"/gi;
  const matches = Array.from(outputText.matchAll(rulePattern));

  matches.forEach((match, index) => {
    const blockStart = match.index ?? 0;
    const blockEnd = matches[index + 1]?.index ?? outputText.length;
    const block = outputText.slice(blockStart, blockEnd);
    const ruleId = normalizeRuleId(match[1]);
    const message = readJsonStringField(block, "message") ?? `Uncovered code for ${ruleId}`;

    issues.push({
      ruleId,
      severity: readSeverity(block),
      message,
      location: {
        line: readJsonNumberField(block, "line"),
        column: readJsonNumberField(block, "column"),
        method: readJsonStringField(block, "method"),
        snippet: readJsonStringField(block, "snippet")
      },
      suggestedFix: readJsonStringField(block, "suggestedFix"),
      confidence: readJsonNumberField(block, "confidence") ?? 0.5
    });
  });

  return {
    issues,
    notes:
      issues.length > 0
        ? ["The model returned invalid JSON; issues were salvaged from the partial output."]
        : []
  };
}

function salvageCoverageGapsFromText(outputText: string): ExtractedIssues {
  const issues: ExtractedIssues["issues"] = [];
  const lineMatches = Array.from(outputText.matchAll(/\b(?:line|行)\s*[:#]?\s*(\d{1,5})\b/gi));

  lineMatches.forEach((match) => {
    const line = Number.parseInt(match[1], 10);
    if (issues.some((issue) => issue.location?.line === line)) {
      return;
    }

    const start = Math.max(0, (match.index ?? 0) - 160);
    const end = Math.min(outputText.length, (match.index ?? 0) + 240);
    const context = outputText.slice(start, end).replace(/\s+/g, " ").trim();
    issues.push({
      ruleId: "coverage:uncovered-line",
      severity: "major",
      message: context || `Uncovered code line ${line}`,
      location: {
        line,
        column: null,
        method: null,
        snippet: null
      },
      suggestedFix: "Add or extend unit tests that execute this uncovered code path.",
      confidence: 0.5
    });
  });

  return {
    issues,
    notes:
      issues.length > 0
        ? ["The model returned invalid JSON; coverage gaps were salvaged from the partial output."]
        : []
  };
}

function normalizeRuleId(ruleId: string): string {
  const javaRuleMatch = ruleId.match(/java\s*[:：]?\s*S\s*(\d+)/i);
  if (javaRuleMatch?.[1]) {
    return `java:S${javaRuleMatch[1]}`;
  }
  return ruleId;
}

function readJsonStringField(text: string, field: string): string | null {
  const escapedField = escapeRegExp(field);
  const match = text.match(new RegExp(`"${escapedField}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, "i"));
  if (!match?.[1]) {
    return null;
  }

  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return match[1];
  }
}

function readJsonNumberField(text: string, field: string): number | null {
  const escapedField = escapeRegExp(field);
  const match = text.match(new RegExp(`"${escapedField}"\\s*:\\s*(\\d+(?:\\.\\d+)?)`, "i"));
  return match?.[1] ? Number.parseFloat(match[1]) : null;
}

function readSeverity(text: string): ExtractedIssues["issues"][number]["severity"] {
  const severity = readJsonStringField(text, "severity")?.toLowerCase();
  if (
    severity === "blocker" ||
    severity === "critical" ||
    severity === "major" ||
    severity === "minor" ||
    severity === "info"
  ) {
    return severity;
  }
  return "unknown";
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readChatCompletionContent(
  completion: OpenAI.Chat.Completions.ChatCompletion,
  stage: string
): string {
  const content = completion.choices[0]?.message?.content;
  if (typeof content === "string" && content.trim()) {
    return content;
  }

  const finishReason = completion.choices[0]?.finish_reason;
  throw new AppError(
    502,
    `The model returned an empty response during ${stage}${finishReason ? ` (finish reason: ${finishReason})` : ""}.`
  );
}

function isChatCompletionsModel(model: string, baseURL?: string): boolean {
  return model.toLowerCase().startsWith("deepseek") || baseURL?.includes("api.deepseek.com") === true;
}

const issueExtractionExample = {
  issues: [
    {
      ruleId: "coverage:uncovered-line",
      severity: "major",
      message: "Line 42 is marked as uncovered, or java:S125 is reported for commented-out code.",
      location: {
        line: 42,
        column: null,
        method: "calculateTotal",
        snippet: "return total;"
      },
      suggestedFix: "Add a unit test that exercises calculateTotal with the branch reaching this return.",
      confidence: 0.9
    }
  ],
  notes: ["Only include report items visible in the SonarLint/Sonar screenshot or PDF."]
};

const fixResultExample = {
  fixedSource: "package demo;\\n\\nimport org.junit.jupiter.api.Test;\\n\\nclass ExampleTest {\\n  @Test\\n  void coversTotalCalculation() {\\n  }\\n}\\n",
  appliedFixes: [{ issueIndex: 0, summary: "Added a unit test for the uncovered calculation branch." }],
  skippedFixes: [{ issueIndex: 1, reason: "The uncovered branch requires unavailable external infrastructure." }],
  warnings: []
};
