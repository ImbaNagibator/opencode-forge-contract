import { Plugin } from "@opencode/plugin"
import {
  addCriterion,
  cancelContract,
  checkCriterion,
  closeContract,
  formatContractForContext,
  formatContractStatus,
  getActiveContract,
  openContract,
  progress,
} from "./contract.ts"
import { contractsFile, readContractsFile, writeContractsFile } from "./state.ts"

interface ContractToolInput {
  action?: string
  spec?: string
  criteria?: unknown
  text?: string
  index?: number
  done?: boolean
  evidence?: string
  replace?: boolean
}

const TOOL_DESCRIPTION = [
  "Manage this session's Forge contract: a short spec locked together with verifiable acceptance criteria.",
  'Use action "open" with `spec` and `criteria` (array of strings) when the user asks to lock a contract/spec or when a task has clear acceptance criteria worth tracking.',
  'While a contract is active, you must not claim the task is complete until every criterion is checked.',
  'Use action "check" with `index` (1-based), `done: true` and non-empty `evidence` describing what was actually verified (test, command, file, result). Use `done: false` to uncheck.',
  'Use "add" (`text`) to add a criterion, "status" to inspect, "close" when all criteria are checked, and "cancel" to abandon the contract.',
].join(" ")

export default Plugin.define({
  id: "opencode-forge-contract",
  async setup(ctx) {
    const file = contractsFile(ctx.location.directory)

    const contextHook = await ctx.session.hook("context", async (event) => {
      try {
        const state = await readContractsFile(file)
        const contract = getActiveContract(state, String(event.sessionID))
        if (contract) event.system.push({ type: "text", text: formatContractForContext(contract) })
      } catch (error) {
        console.error("[forge-contract] failed to inject contract:", error)
      }
    })

    const tools = await ctx.tool.transform((editor) => {
      editor.add({
        name: "forge_contract",
        description: TOOL_DESCRIPTION,
        input: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["open", "add", "check", "status", "close", "cancel"],
              description: "Contract operation to perform.",
            },
            spec: { type: "string", description: 'Full task spec (required for "open").' },
            criteria: {
              type: "array",
              items: { type: "string" },
              description: 'Verifiable acceptance criteria (required for "open").',
            },
            text: { type: "string", description: 'New criterion text (required for "add").' },
            index: {
              type: "integer",
              description: '1-based criterion number (required for "check").',
            },
            done: {
              type: "boolean",
              description: 'For "check": true checks the criterion off (default), false unchecks it.',
            },
            evidence: {
              type: "string",
              description:
                'For "check" with done=true: what was actually verified (test output, command, file, result). Required.',
            },
            replace: {
              type: "boolean",
              description: 'For "open": replace an already active contract.',
            },
          },
          required: ["action"],
          additionalProperties: false,
        },
        execute: async (raw, toolCtx) => {
          const input = (raw ?? {}) as ContractToolInput
          const sessionID = String(toolCtx.sessionID)
          const state = await readContractsFile(file)

          switch (input.action) {
            case "open": {
              const criteria = Array.isArray(input.criteria)
                ? input.criteria.filter((item): item is string => typeof item === "string")
                : []
              if (typeof input.spec !== "string" || !input.spec.trim()) {
                return { content: "Error: `spec` is required to open a contract." }
              }
              if (criteria.length === 0) {
                return { content: "Error: `criteria` must be a non-empty array of strings." }
              }
              const result = openContract(state, sessionID, input.spec, criteria, {
                replace: input.replace === true,
              })
              if (!result.ok || !result.contract) return { content: `Error: ${result.error}` }
              await writeContractsFile(file, result.state)
              return { content: `Contract opened.\n\n${formatContractStatus(result.contract)}` }
            }
            case "add": {
              if (typeof input.text !== "string" || !input.text.trim()) {
                return { content: "Error: `text` is required to add a criterion." }
              }
              const result = addCriterion(state, sessionID, input.text)
              if (!result.ok || !result.contract || !result.criterion) {
                return { content: `Error: ${result.error}` }
              }
              await writeContractsFile(file, result.state)
              const { done, total } = progress(result.contract)
              return {
                content: `Criterion #${total} added (${done}/${total} checked): ${result.criterion.text}`,
              }
            }
            case "check": {
              if (typeof input.index !== "number") {
                return { content: "Error: `index` (1-based criterion number) is required to check a criterion." }
              }
              const done = input.done !== false
              const result = checkCriterion(state, sessionID, input.index, done, input.evidence)
              if (!result.ok || !result.contract || !result.criterion) {
                return { content: `Error: ${result.error}` }
              }
              await writeContractsFile(file, result.state)
              const { done: checked, total } = progress(result.contract)
              return {
                content: `Criterion #${input.index} ${done ? "checked" : "unchecked"} (${checked}/${total} checked).\n\n${formatContractStatus(result.contract)}`,
              }
            }
            case "status": {
              const active = getActiveContract(state, sessionID)
              if (!active) return { content: "No active contract for this session." }
              return { content: formatContractStatus(active) }
            }
            case "close": {
              const result = closeContract(state, sessionID)
              if (!result.ok || !result.contract) return { content: `Error: ${result.error}` }
              await writeContractsFile(file, result.state)
              const { done, total } = progress(result.contract)
              return { content: `Contract closed: ${done}/${total} criteria verified.` }
            }
            case "cancel": {
              const result = cancelContract(state, sessionID)
              if (!result.ok) return { content: `Error: ${result.error}` }
              await writeContractsFile(file, result.state)
              return { content: "Contract cancelled and removed." }
            }
            default:
              return {
                content: `Error: unknown action "${String(input.action)}". Use open, add, check, status, close, or cancel.`,
              }
          }
        },
      })
    })

    return async () => {
      await tools.dispose()
      await contextHook.dispose()
    }
  },
})
