import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import type { ReadOnlyGraphView } from "../types/runtime.js";
import { formatGraphForQuery } from "../graph/projection.js";

const QueryGraphParamsSchema = obj({
  kind: opt(
    oneOf(["all", "facts", "steps", "goal"], {
      description: "Optional slice of the graph to inspect (default: all).",
    }),
  ),
  factId: opt(str({ description: "Optional specific Fact ID (e.g. f001) to read in full." })),
  stepId: opt(str({ description: "Optional specific Step ID (e.g. s001) to read in full." })),
});

export function createQueryGraphTool(
  graphView: ReadOnlyGraphView,
): AgentTool<typeof QueryGraphParamsSchema, { kind: string }> {
  return {
    name: "query_graph",
    label: "Query Graph",
    description:
      "Read-only query of the FGS graph (confirmed Facts, prior Steps, and Goal). You cannot mutate the graph directly.",
    parameters: QueryGraphParamsSchema,
    executionMode: "sequential",
    execute: async (_toolCallId, params) => {
      const text = formatGraphForQuery(graphView.getState(), {
        ...(params.kind !== undefined ? { kind: params.kind } : {}),
        ...(params.factId !== undefined ? { factId: params.factId } : {}),
        ...(params.stepId !== undefined ? { stepId: params.stepId } : {}),
      });
      return {
        content: [{ type: "text", text }],
        details: { kind: params.factId ? "fact" : params.stepId ? "step" : (params.kind ?? "all") },
      };
    },
  };
}
