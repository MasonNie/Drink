import type { AgentTool } from "@earendil-works/pi-agent-core";
import { arr, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import type { DecideDecision } from "../types/runtime.js";

const PlanStepParamsSchema = obj({
  objective: str({
    description: "Focused, single verifiable objective for the next Execute step.",
  }),
  hypothesis: str({
    description: "Why this step is chosen now based on confirmed Facts and untestedVariants.",
  }),
  basedOnFactIds: opt(
    arr(str(), {
      description:
        "Fact IDs (e.g. ['f001', 'f003']) automatically expanded into Execute's clean session. Execute ONLY auto-receives Facts listed here, so include ALL prerequisite Fact IDs needed for this step (endpoints, formats, saved /workspace paths, etc.), not just the latest Fact.",
    }),
  ),
});

const StopTaskParamsSchema = obj({
  outcome: oneOf(["achieved", "exhausted", "blocked"], {
    description: "Why the task is stopping: achieved, exhausted, or blocked.",
  }),
  summary: str({
    description:
      "Concise evidence-grounded summary of the final outcome. When outcome is 'achieved', include the verbatim observed result/proof from supporting Fact(s).",
  }),
  supportingFactIds: opt(
    arr(str(), {
      description:
        "Fact IDs supporting the stop decision. Required (non-empty list of existing Fact IDs) when outcome is 'achieved'; if provided for any outcome, every ID must exist in Graph History.",
    }),
  ),
});

/**
 * Decide toolset: STRICTLY two tools (`plan_step`, `stop_task`).
 * DecideProjection covers the full V1 graph state; no `read_graph_detail` tool exists.
 */
export function createDecideTools(
  onDecision: (decision: DecideDecision) => void,
  validFactIds?: ReadonlySet<string>,
): AgentTool<any, any>[] {
  const planStepTool: AgentTool<typeof PlanStepParamsSchema, { accepted: boolean }> = {
    name: "plan_step",
    label: "Plan Step",
    description:
      "Commit to the next single, bounded Execute step. Terminates this Decide turn immediately.",
    parameters: PlanStepParamsSchema,
    executionMode: "sequential",
    execute: async (_toolCallId, params) => {
      const objective = params.objective.trim();
      const hypothesis = params.hypothesis.trim();
      if (!objective || !hypothesis) {
        return {
          isError: true,
          content: [{ type: "text", text: "plan_step rejected: objective and hypothesis must be non-empty." }],
          details: { accepted: false },
        };
      }
      onDecision({
        kind: "plan_step",
        objective,
        hypothesis,
        basedOnFactIds: (params.basedOnFactIds ?? []).map((id) => id.trim()).filter(Boolean),
      });
      return {
        content: [{ type: "text", text: "Step planned. Dispatching Execute." }],
        details: { accepted: true },
        terminate: true,
      };
    },
  };

  const stopTaskTool: AgentTool<typeof StopTaskParamsSchema, { accepted: boolean }> = {
    name: "stop_task",
    label: "Stop Task",
    description:
      "Explicitly stop the outer loop when the objective is achieved, exhausted, or blocked. Terminates immediately.",
    parameters: StopTaskParamsSchema,
    executionMode: "sequential",
    execute: async (_toolCallId, params) => {
      const summary = params.summary.trim();
      if (!summary) {
        return {
          isError: true,
          content: [{ type: "text", text: "stop_task rejected: summary must be non-empty." }],
          details: { accepted: false },
        };
      }
      const supportingFactIds = (params.supportingFactIds ?? []).map((id) => id.trim()).filter(Boolean);
      if (validFactIds !== undefined) {
        if (params.outcome === "achieved" && supportingFactIds.length === 0) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: "stop_task rejected: outcome='achieved' requires at least one existing Fact ID in supportingFactIds.",
              },
            ],
            details: { accepted: false },
          };
        }
        if (supportingFactIds.length > 0) {
          const missing = supportingFactIds.filter((id) => !validFactIds.has(id));
          if (missing.length > 0) {
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: `stop_task rejected: unknown supportingFactIds [${missing.join(", ")}]. Cite only existing Fact IDs from Graph History.`,
                },
              ],
              details: { accepted: false },
            };
          }
        }
      }
      onDecision({
        kind: "stop_task",
        outcome: params.outcome,
        summary,
        supportingFactIds,
      });
      return {
        content: [{ type: "text", text: "Stop decision accepted." }],
        details: { accepted: true },
        terminate: true,
      };
    },
  };

  return [planStepTool, stopTaskTool];
}
