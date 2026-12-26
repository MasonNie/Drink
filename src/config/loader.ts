import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Api, Model, ProviderStreams } from "@earendil-works/pi-ai";
import { createModels, createProvider, envApiKeyAuth } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { azureOpenAIResponsesApi } from "@earendil-works/pi-ai/api/azure-openai-responses.lazy";
import { bedrockConverseStreamApi } from "@earendil-works/pi-ai/api/bedrock-converse-stream.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { mistralConversationsApi } from "@earendil-works/pi-ai/api/mistral-conversations.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import type {
  BudgetConfig,
  ModelProfile,
  OutputTruncationConfig,
  ResolvedModelConfig,
  SandboxConfig,
  TaskConfig,
} from "../types/config.js";

export const DEFAULT_TRUNCATION_CONFIG: Required<OutputTruncationConfig> = {
  enabled: true,
  maxLines: 120,
  headLines: 50,
  tailLines: 50,
  maxBytes: 24576,
};

export const DEFAULT_SANDBOX_CONFIG: Required<
  Pick<
    SandboxConfig,
    | "containerMode"
    | "image"
    | "network"
    | "addHostGateway"
    | "commandTimeoutSec"
    | "memoryMb"
    | "cpus"
    | "pidsLimit"
    | "keepContainer"
  >
> & { truncation: Required<OutputTruncationConfig> } = {
  containerMode: "ephemeral",
  image: "drink-kali-slim:latest",
  network: "bridge",
  addHostGateway: true,
  commandTimeoutSec: 90,
  memoryMb: 2048,
  cpus: 2,
  pidsLimit: 256,
  keepContainer: false,
  truncation: { ...DEFAULT_TRUNCATION_CONFIG },
};

export const DEFAULT_BUDGET_CONFIG: Required<
  Pick<BudgetConfig, "maxDecideTurns" | "maxStepTurns" | "maxBaselineTurns">
> = {
  maxDecideTurns: 3,
  maxStepTurns: 15,
  maxBaselineTurns: 40,
};

export function normalizeTruncationConfig(
  cfg?: OutputTruncationConfig,
): Required<OutputTruncationConfig> {
  return {
    enabled: cfg?.enabled ?? DEFAULT_TRUNCATION_CONFIG.enabled,
    maxLines: cfg?.maxLines ?? DEFAULT_TRUNCATION_CONFIG.maxLines,
    headLines: cfg?.headLines ?? DEFAULT_TRUNCATION_CONFIG.headLines,
    tailLines: cfg?.tailLines ?? DEFAULT_TRUNCATION_CONFIG.tailLines,
    maxBytes: cfg?.maxBytes ?? DEFAULT_TRUNCATION_CONFIG.maxBytes,
  };
}

export function normalizeTaskConfig(raw: TaskConfig): TaskConfig {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid task config: expected JSON object");
  }
  if (!raw.taskId || typeof raw.taskId !== "string" || !raw.taskId.trim()) {
    throw new Error("Invalid task config: taskId must be a non-empty string");
  }
  if (!raw.objective || typeof raw.objective !== "string" || !raw.objective.trim()) {
    throw new Error("Invalid task config: objective must be a non-empty string");
  }
  if (!raw.target || typeof raw.target !== "object") {
    throw new Error("Invalid task config: target is required");
  }
  if (!raw.target.name || typeof raw.target.name !== "string" || !raw.target.name.trim()) {
    throw new Error("Invalid task config: target.name must be a non-empty string");
  }
  if (!Array.isArray(raw.target.endpoints) || raw.target.endpoints.length === 0) {
    throw new Error("Invalid task config: target.endpoints must be a non-empty string array");
  }
  if (!raw.budget || typeof raw.budget !== "object") {
    throw new Error("Invalid task config: budget is required");
  }
  if (typeof raw.budget.maxTotalTokens !== "number" || raw.budget.maxTotalTokens <= 0) {
    throw new Error("Invalid task config: budget.maxTotalTokens must be > 0");
  }
  if (typeof raw.budget.maxOuterRounds !== "number" || raw.budget.maxOuterRounds <= 0) {
    throw new Error("Invalid task config: budget.maxOuterRounds must be > 0");
  }

  const sandbox: SandboxConfig = {
    ...DEFAULT_SANDBOX_CONFIG,
    ...(raw.sandbox ?? {}),
    truncation: normalizeTruncationConfig(raw.sandbox?.truncation),
  };

  if (sandbox.containerMode === "attach" && !sandbox.attachContainer?.trim()) {
    throw new Error("Invalid task config: sandbox.attachContainer is required in attach mode");
  }

  const budget: BudgetConfig = {
    ...raw.budget,
    maxDecideTurns: raw.budget.maxDecideTurns ?? DEFAULT_BUDGET_CONFIG.maxDecideTurns,
    maxStepTurns: raw.budget.maxStepTurns ?? DEFAULT_BUDGET_CONFIG.maxStepTurns,
    maxBaselineTurns: raw.budget.maxBaselineTurns ?? DEFAULT_BUDGET_CONFIG.maxBaselineTurns,
  };

  return {
    taskId: raw.taskId.trim(),
    objective: raw.objective.trim(),
    target: {
      name: raw.target.name.trim(),
      endpoints: raw.target.endpoints.map((ep) => String(ep).trim()).filter(Boolean),
      ...(raw.target.notes !== undefined ? { notes: raw.target.notes } : {}),
    },
    sandbox,
    budget,
    ...(raw.tags ? { tags: [...raw.tags] } : {}),
  };
}

export async function loadTaskConfig(filePath: string): Promise<TaskConfig> {
  const absPath = resolve(filePath);
  const content = await readFile(absPath, "utf8");
  const parsed = JSON.parse(content) as TaskConfig;
  return normalizeTaskConfig(parsed);
}

export async function loadModelProfile(filePath: string): Promise<ModelProfile> {
  const absPath = resolve(filePath);
  const content = await readFile(absPath, "utf8");
  const parsed = JSON.parse(content) as ModelProfile;
  validateModelProfile(parsed);
  return parsed;
}

export function validateModelProfile(profile: ModelProfile): void {
  if (!profile || typeof profile !== "object") {
    throw new Error("Invalid model profile: expected JSON object");
  }
  if (!profile.profileId || typeof profile.profileId !== "string" || !profile.profileId.trim()) {
    throw new Error("Invalid model profile: profileId must be a non-empty string");
  }
  if (profile.mode === "builtin") {
    if (!profile.provider || !profile.modelId) {
      throw new Error("Invalid builtin model profile: provider and modelId are required");
    }
    return;
  }
  if (profile.mode === "custom") {
    if (!profile.provider || !profile.modelId || !profile.api || !profile.baseUrl || !profile.apiKeyEnv) {
      throw new Error(
        "Invalid custom model profile: provider, modelId, api, baseUrl, and apiKeyEnv are required",
      );
    }
    if (typeof profile.contextWindow !== "number" || profile.contextWindow <= 0) {
      throw new Error("Invalid custom model profile: contextWindow must be > 0");
    }
    if (typeof profile.maxTokens !== "number" || profile.maxTokens <= 0) {
      throw new Error("Invalid custom model profile: maxTokens must be > 0");
    }
    return;
  }
  throw new Error(`Invalid model profile mode: expected "builtin" or "custom"`);
}

function getLazyApiStreams(api: Api): ProviderStreams {
  switch (api) {
    case "openai-completions":
      return openAICompletionsApi();
    case "openai-responses":
      return openAIResponsesApi();
    case "anthropic-messages":
      return anthropicMessagesApi();
    case "google-generative-ai":
      return googleGenerativeAIApi();
    case "mistral-conversations":
      return mistralConversationsApi();
    case "azure-openai-responses":
      return azureOpenAIResponsesApi();
    case "bedrock-converse-stream":
      return bedrockConverseStreamApi();
    default:
      throw new Error(
        `Unsupported custom model profile api "${api}". Supported: openai-completions, openai-responses, anthropic-messages, google-generative-ai, mistral-conversations, azure-openai-responses, bedrock-converse-stream.`,
      );
  }
}

export function resolveModelProfile(profile: ModelProfile): ResolvedModelConfig {
  validateModelProfile(profile);

  if (profile.mode === "builtin") {
    const models = builtinModels();
    const baseModel = models.getModel(profile.provider, profile.modelId);
    if (!baseModel) {
      throw new Error(
        `Built-in model not found: provider="${profile.provider}", modelId="${profile.modelId}"`,
      );
    }
    const mergedHeaders =
      profile.headers || baseModel.headers
        ? Object.fromEntries(
            Object.entries({ ...(baseModel.headers ?? {}), ...(profile.headers ?? {}) }).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : undefined;

    const model: Model<Api> = {
      ...baseModel,
      ...(profile.baseUrl ? { baseUrl: profile.baseUrl } : {}),
      ...(mergedHeaders ? { headers: mergedHeaders } : {}),
      ...(profile.compat ? { compat: profile.compat as Model<Api>["compat"] } : {}),
    };

    const apiKey = profile.apiKeyEnv ? process.env[profile.apiKeyEnv] : undefined;

    return {
      profileId: profile.profileId,
      models,
      model,
      ...(apiKey !== undefined ? { apiKey } : {}),
      ...(profile.thinkingLevel !== undefined ? { thinkingLevel: profile.thinkingLevel } : {}),
      ...(profile.temperature !== undefined ? { temperature: profile.temperature } : {}),
      ...(profile.maxTokens !== undefined ? { maxTokens: profile.maxTokens } : {}),
      ...(profile.timeoutMs !== undefined ? { timeoutMs: profile.timeoutMs } : {}),
    };
  }

  const models = createModels();
  const apiStreams = getLazyApiStreams(profile.api);
  const headersObj = profile.headers
    ? Object.fromEntries(
        Object.entries(profile.headers).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      )
    : undefined;

  const model: Model<Api> = {
    id: profile.modelId,
    name: profile.name ?? profile.modelId,
    api: profile.api,
    provider: profile.provider,
    baseUrl: profile.baseUrl,
    reasoning: profile.reasoning ?? false,
    input: ["text"],
    cost: profile.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: profile.contextWindow,
    maxTokens: profile.maxTokens,
    ...(headersObj ? { headers: headersObj } : {}),
    ...(profile.compat ? { compat: profile.compat as Model<Api>["compat"] } : {}),
  };

  models.setProvider(
    createProvider({
      id: profile.provider,
      name: profile.provider,
      baseUrl: profile.baseUrl,
      ...(profile.headers ? { headers: profile.headers } : {}),
      auth: { apiKey: envApiKeyAuth(`${profile.provider} API key`, [profile.apiKeyEnv]) },
      models: [model],
      api: apiStreams,
    }),
  );

  const apiKey = process.env[profile.apiKeyEnv];

  return {
    profileId: profile.profileId,
    models,
    model,
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(profile.thinkingLevel !== undefined ? { thinkingLevel: profile.thinkingLevel } : {}),
    ...(profile.temperature !== undefined ? { temperature: profile.temperature } : {}),
    maxTokens: profile.maxTokens,
    ...(profile.timeoutMs !== undefined ? { timeoutMs: profile.timeoutMs } : {}),
  };
}
