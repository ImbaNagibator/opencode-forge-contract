import { join } from "node:path"
import {
  emptyContracts,
  type Contract,
  type ContractsState,
  type Criterion,
} from "./contract.ts"
import { readJson, resolveProjectRoot, writeJson } from "./store.ts"

export function contractsFile(directory: string): string {
  return join(resolveProjectRoot(directory), ".opencode", "forge", "contracts.json")
}

function isCriterion(value: unknown): value is Criterion {
  if (!value || typeof value !== "object") return false
  const criterion = value as Record<string, unknown>
  return (
    typeof criterion.id === "string" &&
    typeof criterion.text === "string" &&
    typeof criterion.done === "boolean" &&
    (criterion.evidence === undefined || typeof criterion.evidence === "string") &&
    (criterion.checkedAt === undefined || typeof criterion.checkedAt === "number")
  )
}

function isContract(value: unknown): value is Contract {
  if (!value || typeof value !== "object") return false
  const contract = value as Record<string, unknown>
  return (
    typeof contract.sessionID === "string" &&
    typeof contract.spec === "string" &&
    Array.isArray(contract.criteria) &&
    contract.criteria.every(isCriterion) &&
    typeof contract.createdAt === "number" &&
    typeof contract.updatedAt === "number" &&
    (contract.closedAt === undefined || typeof contract.closedAt === "number")
  )
}

export async function readContractsFile(file: string): Promise<ContractsState> {
  const raw = await readJson<{ contracts?: unknown } | undefined>(file, undefined)
  if (!raw || !raw.contracts || typeof raw.contracts !== "object") return emptyContracts()
  const contracts: Record<string, Contract> = {}
  for (const [sessionID, value] of Object.entries(raw.contracts as Record<string, unknown>)) {
    if (isContract(value)) contracts[sessionID] = value
  }
  return { version: 1, contracts }
}

export async function writeContractsFile(file: string, state: ContractsState): Promise<void> {
  await writeJson(file, state)
}
