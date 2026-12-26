import type { AgentTool } from "@earendil-works/pi-agent-core";
import { arr, bool, obj, opt, str } from "@earendil-works/pi-schema";
import type { ConditionalFactInput } from "../types/graph.js";
import type { SubmitFactToolDetails } from "../types/runtime.js";

const SubmitFactParamsSchema = obj({
  claim: str({
    description:
      "Concise factual claim strictly scoped to what was observed under `condition`. Never generalize a negative result on one input surface into a blanket claim that an entire class/mechanism is negative or exhausted.",
  }),
  condition: str({
    description:
      "Required: exact triggering condition (identity/auth state, HTTP method, path, headers, or parameter variant).",
  }),
  rawObservation: str({
    description:
      "Required: verbatim raw status code, key response header/body excerpt, or command output snippet.",
  }),
  untestedVariants: arr(str(), {
    description:
      "Required: 1-3 concise local scope boundaries for THIS specific condition that were NOT tested (e.g. authenticated cookie, POST method, other endpoints). Even when an observation satisfies the goal, list concrete untested scope boundaries and never pass [] or placeholders like 'none'/'无'. Do NOT treat this as a global todo list or copy earlier steps' plans.",
  }),
  evidenceRefs: opt(
    arr(str(), {
      description: "Optional `/workspace/.tool_outputs/...` or workspace artifact paths supporting this fact.",
    }),
  ),
  finishStep: opt(
    bool({
      description: "Set true when this step's question is answered and you want to conclude the Execute step immediately.",
    }),
  ),
});

const PLACEHOLDER_VALUES = new Set([
  "none",
  "n/a",
  "na",
  "null",
  "nil",
  "undefined",
  "tbd",
  "todo",
  "unknown",
  "empty",
  "-",
  "--",
  "...",
  "无",
  "暂无",
  "没有",
  "未知",
  "略",
  "待定",
]);

function isSubstantive(value: string): { ok: true; cleaned: string } | { ok: false; reason: string } {
  const cleaned = value.trim();
  if (!cleaned) {
    return { ok: false, reason: "must not be empty or whitespace" };
  }
  const lowered = cleaned.toLowerCase();
  if (PLACEHOLDER_VALUES.has(lowered)) {
    return { ok: false, reason: `placeholder value "${cleaned}" is rejected` };
  }
  if (cleaned.length < 3) {
    return { ok: false, reason: `too short ("${cleaned}"); provide concrete detail` };
  }
  return { ok: true, cleaned };
}

export type FactValidationResult =
  | { ok: true; value: ConditionalFactInput }
  | { ok: false; reason: string };

/**
 * Day 1 Defense #1: Strict inline validation for conditional Facts.
 * Missing, empty, or placeholder values in `condition`, `rawObservation`, or `untestedVariants` are rejected.
 */
export function validateConditionalFact(raw: unknown): FactValidationResult {
  if (!raw || typeof raw !== "object") {
    return { ok: false, reason: "arguments must be an object" };
  }
  const input = raw as Record<string, unknown>;
  const errors: string[] = [];

  if (typeof input.claim !== "string") {
    errors.push("claim is required (string)");
  } else {
    const check = isSubstantive(input.claim);
    if (!check.ok) errors.push(`claim ${check.reason}`);
  }

  if (typeof input.condition !== "string") {
    errors.push("condition is required (string: identity/auth/path/method/param variant)");
  } else {
    const check = isSubstantive(input.condition);
    if (!check.ok) errors.push(`condition ${check.reason}`);
  }

  if (typeof input.rawObservation !== "string") {
    errors.push("rawObservation is required (string: verbatim status code or output snippet)");
  } else {
    const check = isSubstantive(input.rawObservation);
    if (!check.ok) errors.push(`rawObservation ${check.reason}`);
  }

  let validVariants: string[] = [];
  if (!Array.isArray(input.untestedVariants) || input.untestedVariants.length === 0) {
    errors.push("untestedVariants is required (non-empty string array listing untested variations)");
  } else {
    for (let i = 0; i < input.untestedVariants.length; i += 1) {
      const item = input.untestedVariants[i];
      if (typeof item !== "string") {
        errors.push(`untestedVariants[${i}] must be a string`);
        continue;
      }
      const check = isSubstantive(item);
      if (!check.ok) {
        errors.push(`untestedVariants[${i}] ${check.reason}`);
        continue;
      }
      validVariants.push(check.cleaned);
    }
    if (validVariants.length === 0) {
      errors.push("untestedVariants must contain at least one concrete untested variation");
    }
  }

  if (errors.length > 0) {
    return { ok: false, reason: errors.join("; ") };
  }

  const evidenceRefs = Array.isArray(input.evidenceRefs)
    ? input.evidenceRefs.map((e) => String(e).trim()).filter(Boolean)
    : undefined;

  return {
    ok: true,
    value: {
      claim: (input.claim as string).trim(),
      condition: (input.condition as string).trim(),
      rawObservation: (input.rawObservation as string).trim(),
      untestedVariants: validVariants,
      ...(evidenceRefs && evidenceRefs.length > 0 ? { evidenceRefs } : {}),
    },
  };
}

export interface CreateSubmitFactToolOptions {
  /** Outer loop commits staged facts after Execute returns; Execute never writes graph.jsonl directly. */
  onAccepted: (fact: ConditionalFactInput, finishStep: boolean) => void;
}

export function createSubmitFactTool(
  opts: CreateSubmitFactToolOptions,
): AgentTool<typeof SubmitFactParamsSchema, SubmitFactToolDetails> {
  return {
    name: "submit_fact",
    label: "Submit Fact",
    description:
      "Record a verified, conditioned Fact for this step. ALL three semantic fields are mandatory: `condition` (identity/path/method/params), `rawObservation` (verbatim status code or snippet), and `untestedVariants` (explicit non-empty list of 1-3 concrete untested scope boundaries, even when the goal is satisfied; never [] or placeholders like 'none'/'无'). Missing or placeholder fields are rejected.",
    parameters: SubmitFactParamsSchema,
    executionMode: "sequential",
    execute: async (_toolCallId, params) => {
      const validation = validateConditionalFact(params);
      if (!validation.ok) {
        const rejectReason = validation.reason;
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `submit_fact rejected: ${rejectReason}. Re-submit with concrete condition, rawObservation, and non-empty untestedVariants (even when the goal is satisfied, list 1-3 concrete untested scope boundaries rather than [] or placeholders like 'none'/'无').`,
            },
          ],
          details: {
            accepted: false,
            rejectReason,
          },
        };
      }

      const finishStep = Boolean(params.finishStep);
      opts.onAccepted(validation.value, finishStep);

      return {
        isError: false,
        content: [
          {
            type: "text",
            text: finishStep
              ? "Fact accepted and staged. Ending Execute step now so the outer loop can persist it."
              : "Fact accepted and staged for persistence at the end of this step.",
          },
        ],
        details: {
          accepted: true,
          factInput: validation.value,
          finishStep,
        },
        ...(finishStep ? { terminate: true } : {}),
      };
    },
  };
}
