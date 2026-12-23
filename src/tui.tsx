import { Show, createSignal } from "solid-js"
import { Plugin } from "@opencode/plugin/tui"
import {
  addCriterion,
  checkCriterion,
  getActiveContract,
  progress,
  type ContractsState,
} from "./contract.ts"
import { contractsFile, readContractsFile, writeContractsFile } from "./state.ts"

function truncate(value: string, max: number): string {
  const flat = value.replace(/\s+/g, " ").trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

export default Plugin.define({
  id: "forge.contract",
  async setup(context) {
    const directory = context.location?.directory ?? context.data.location.default().directory
    const file = contractsFile(directory)
    const [state, setState] = createSignal<ContractsState>({ version: 1, contracts: {} })

    const refresh = async () => {
      try {
        setState(await readContractsFile(file))
      } catch {
        // Keep the last known state; the next poll retries.
      }
    }
    await refresh()
    const timer = setInterval(() => void refresh(), 1500)

    const persist = async (next: ContractsState) => {
      setState(next)
      await writeContractsFile(file, next)
    }

    const currentSession = (): string | undefined => {
      const route = context.ui.router.current()
      return route.type === "session" ? route.sessionID : undefined
    }

    const manageContract = async () => {
      const sessionID = currentSession()
      if (!sessionID) {
        context.ui.toast.show({
          title: "Forge Contract",
          message: "Open a session first.",
          variant: "warning",
        })
        return
      }
      while (true) {
        const latest = await readContractsFile(file)
        setState(latest)
        const contract = getActiveContract(latest, sessionID)
        if (!contract) {
          context.ui.toast.show({
            title: "Forge Contract",
            message: "No active contract for this session. Ask the agent to open one with forge_contract.",
            variant: "info",
          })
          return
        }
        const { done, total } = progress(contract)
        const picked = await context.ui.dialog.select<string>({
          title: `Contract ${done}/${total}`,
          placeholder: "View the spec or toggle a criterion",
          options: [
            { title: "View spec", value: "__spec", description: truncate(contract.spec, 160) },
            ...contract.criteria.map((criterion, position) => ({
              title: `${criterion.done ? "[x]" : "[ ]"} ${position + 1}. ${criterion.text}`,
              value: `criterion:${position + 1}`,
              description: criterion.evidence
                ? `evidence: ${truncate(criterion.evidence, 160)}`
                : "not checked yet",
              category: criterion.done ? "Checked" : "Unchecked",
            })),
          ],
        })
        if (picked === undefined) return
        if (picked === "__spec") {
          await context.ui.dialog.alert({ title: "Contract spec", message: contract.spec })
          continue
        }
        const index = Number(picked.slice("criterion:".length))
        const criterion = contract.criteria[index - 1]
        if (!criterion) continue
        const targetDone = !criterion.done
        const result = checkCriterion(
          latest,
          sessionID,
          index,
          targetDone,
          targetDone ? "confirmed by user" : undefined,
        )
        if (!result.ok) {
          context.ui.toast.show({ title: "Forge Contract", message: result.error ?? "Failed", variant: "warning" })
          continue
        }
        await persist(result.state)
        context.ui.toast.show({
          title: "Forge Contract",
          message: `${targetDone ? "Checked" : "Unchecked"} #${index}: ${truncate(criterion.text, 80)}`,
          variant: targetDone ? "success" : "info",
        })
      }
    }

    const addCriterionPrompt = async () => {
      const sessionID = currentSession()
      if (!sessionID) {
        context.ui.toast.show({ title: "Forge Contract", message: "Open a session first.", variant: "warning" })
        return
      }
      const text = await context.ui.dialog.prompt({
        title: "New acceptance criterion",
        description: "What must be true for the task to count as done?",
        placeholder: "e.g. `npm test` passes and the new command is documented",
      })
      if (text === undefined || !text.trim()) return
      const latest = await readContractsFile(file)
      const result = addCriterion(latest, sessionID, text)
      if (!result.ok || !result.contract) {
        context.ui.toast.show({
          title: "Forge Contract",
          message: result.error ?? "Failed to add criterion",
          variant: "warning",
        })
        return
      }
      await persist(result.state)
      const { total } = progress(result.contract)
      context.ui.toast.show({
        title: "Forge Contract",
        message: `Criterion #${total} added`,
        variant: "success",
      })
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "forge-contract.manage",
          title: "Forge Contract: review or toggle criteria",
          description: "View the active contract and check criteria off or back on",
          group: "Forge",
          palette: true,
          slash: { name: "contract" },
          run: () => manageContract(),
        },
        {
          id: "forge-contract.add",
          title: "Forge Contract: add criterion",
          description: "Add an acceptance criterion to the active contract",
          group: "Forge",
          palette: true,
          run: () => addCriterionPrompt(),
        },
      ],
    }))

    const removeSlot = context.ui.slot({
      append: "prompt.footer.status",
      render: (props) => {
        const label = () => {
          const sessionID = props.sessionID
          if (!sessionID) return undefined
          const contract = getActiveContract(state(), sessionID)
          if (!contract) return undefined
          const { done, total } = progress(contract)
          return `${done}/${total}`
        }
        return (
          <Show when={label()}>
            {(value) => <text fg={context.theme.text.feedback.info.base}>contract {value()}</text>}
          </Show>
        )
      },
    })

    return () => {
      clearInterval(timer)
      removeSlot()
    }
  },
})
