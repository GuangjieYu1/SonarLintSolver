import OpenAI from "openai";
import { AppError } from "./errors.js";
import type { ReviewClient, ExtractIssuesInput, FixSourceInput } from "./reviewClient.js";
import {
  ExtractedIssuesSchema,
  FixResultSchema,
  fixResultJsonSchema,
  issueExtractionJsonSchema
} from "./schemas.js";

interface OpenAIReviewClientOptions {
  apiKey: string;
  baseURL?: string;
  model: string;
}

export class OpenAIReviewClient implements ReviewClient {
  private readonly client: OpenAI;
  private readonly useChatCompletions: boolean;
  private readonly model: string;

  constructor(options: OpenAIReviewClientOptions) {
    if (!options.apiKey) {
      throw new AppError(500, "LLM_API_KEY, DEEPSEEK_API_KEY, or OPENAI_API_KEY is not configured.");
    }

    this.client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL });
    this.model = options.model;
    this.useChatCompletions = isChatCompletionsModel(options.model, options.baseURL);
  }

  async extractIssues(input: ExtractIssuesInput) {
    if (this.useChatCompletions) {
      return this.extractIssuesWithChatCompletions(input);
    }

    const response = await this.client.responses.create({
      model: this.model,
      input: [
        {
          role: "system",
          content:
            "You extract visible SonarLint reviewer issues from screenshots. Return only JSON that matches the schema. Do not invent issues that are not visible."
        },
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: [
                "Read the attached SonarLint reviewer web page screenshot.",
                "Extract only issues that appear to target the provided Java class.",
                "If a field is not visible, use null or unknown as appropriate.",
                "Use confidence from 0 to 1 based on screenshot readability.",
                "Java source:",
                "```java",
                input.javaSource,
                "```"
              ].join("\n")
            },
            {
              type: "input_image",
              image_url: input.screenshotDataUrl,
              detail: "high"
            }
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
    });

    return ExtractedIssuesSchema.parse(parseOutputJson(response.output_text));
  }

  async fixSource(input: FixSourceInput) {
    if (this.useChatCompletions) {
      return this.fixSourceWithChatCompletions(input);
    }

    const response = await this.client.responses.create({
      model: this.model,
      input: [
        {
          role: "system",
          content: [
            "You modify one Java source file according to visible SonarLint findings.",
            "Return only JSON that matches the schema.",
            "The fixedSource field must contain the complete Java file, not a patch and not Markdown.",
            "Apply only fixes that are safe from the supplied source and issue list.",
            "Skip uncertain fixes instead of guessing.",
            "Preserve package name, public type name, behavior, and formatting style where possible.",
            "Do not add external dependencies. Prefer standard Java library changes only when needed."
          ].join(" ")
        },
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: [
                "Issues JSON:",
                JSON.stringify(input.issues, null, 2),
                "",
                "Java source:",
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
    });

    return FixResultSchema.parse(parseOutputJson(response.output_text));
  }

  private async extractIssuesWithChatCompletions(input: ExtractIssuesInput) {
    const completion = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: "system",
          content: [
            "You extract visible SonarLint reviewer issues from screenshots.",
            "Return json only. Do not return Markdown.",
            "Do not invent issues that are not visible.",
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
                "Read the attached SonarLint reviewer web page screenshot.",
                "Extract only issues that appear to target the provided Java class.",
                "If a field is not visible, use null or unknown as appropriate.",
                "Use confidence from 0 to 1 based on screenshot readability.",
                "Return valid json.",
                "Java source:",
                "```java",
                input.javaSource,
                "```"
              ].join("\n")
            },
            {
              type: "image_url",
              image_url: {
                url: input.screenshotDataUrl
              }
            }
          ]
        }
      ],
      response_format: { type: "json_object" },
      max_tokens: 4000
    });

    return ExtractedIssuesSchema.parse(parseOutputJson(readChatCompletionContent(completion)));
  }

  private async fixSourceWithChatCompletions(input: FixSourceInput) {
    const completion = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: "system",
          content: [
            "You modify one Java source file according to visible SonarLint findings.",
            "Return json only. Do not return Markdown.",
            "The fixedSource field must contain the complete Java file, not a patch.",
            "Apply only fixes that are safe from the supplied source and issue list.",
            "Skip uncertain fixes instead of guessing.",
            "Preserve package name, public type name, behavior, and formatting style where possible.",
            "Do not add external dependencies. Prefer standard Java library changes only when needed.",
            "The json object must have this shape:",
            JSON.stringify(fixResultExample)
          ].join("\n")
        },
        {
          role: "user",
          content: [
            "Issues JSON:",
            JSON.stringify(input.issues, null, 2),
            "",
            "Java source:",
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
    });

    return FixResultSchema.parse(parseOutputJson(readChatCompletionContent(completion)));
  }
}

function parseOutputJson(outputText: string) {
  if (!outputText) {
    throw new AppError(502, "The model returned an empty response.");
  }

  try {
    return JSON.parse(outputText);
  } catch {
    throw new AppError(502, "The model returned invalid JSON.");
  }
}

function readChatCompletionContent(completion: OpenAI.Chat.Completions.ChatCompletion): string {
  const content = completion.choices[0]?.message?.content;
  if (typeof content !== "string") {
    throw new AppError(502, "The model returned an empty response.");
  }

  return content;
}

function isChatCompletionsModel(model: string, baseURL?: string): boolean {
  return model.toLowerCase().startsWith("deepseek") || baseURL?.includes("api.deepseek.com") === true;
}

const issueExtractionExample = {
  issues: [
    {
      ruleId: "java:S1168",
      severity: "major",
      message: "Return an empty collection instead of null.",
      location: {
        line: 12,
        column: null,
        method: "items",
        snippet: "return null;"
      },
      suggestedFix: "Return an empty collection.",
      confidence: 0.9
    }
  ],
  notes: ["Only include issues visible in the screenshot."]
};

const fixResultExample = {
  fixedSource: "package demo;\\n\\nclass Example {\\n}\\n",
  appliedFixes: [{ issueIndex: 0, summary: "Returned an empty collection instead of null." }],
  skippedFixes: [{ issueIndex: 1, reason: "The screenshot does not show enough context." }],
  warnings: []
};
