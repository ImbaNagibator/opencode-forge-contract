export interface Criterion {
  id: string
  text: string
  done: boolean
  evidence?: string
  checkedAt?: number
}

export interface Contract {
  sessionID: string
  spec: string
  criteria: Criterion[]
  createdAt: number
  updatedAt: number
  closedAt?: number
}

export interface ContractsState {
  version: 1
  contracts: Record<string, Contract>
}

export const CONTRACT_LIMITS = {
  spec: 4000,
  criterion: 300,
  evidence: 500,
  maxCriteria: 30,
  injectChars: 4000,
} as const

export function emptyContracts(): ContractsState {
  return { version: 1, contracts: {} }
}

export function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

export function getContract(state: ContractsState, sessionID: string): Contract | undefined {
  return state.contracts[sessionID]
}

export function getActiveContract(state: ContractsState, sessionID: string): Contract | undefined {
  const contract = state.contracts[sessionID]
  return contract && !contract.closedAt ? contract : undefined
}

export function progress(contract: Contract): { done: number; total: number } {
  const total = contract.criteria.length
  const done = contract.criteria.filter((criterion) => criterion.done).length
  return { done, total }
}

function cap(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

export interface OpenOptions {
  replace?: boolean
  now?: number
}

export interface OpenResult {
  ok: boolean
  state: ContractsState
  contract?: Contract
  error?: string
}

export function openContract(
  state: ContractsState,
  sessionID: string,
  specInput: string,
  criteriaInput: readonly string[],
  options: OpenOptions = {},
): OpenResult {
  const spec = specInput.trim()
  if (!spec) return { ok: false, state, error: "Contract spec is required." }
  if (spec.length > CONTRACT_LIMITS.spec) {
    return { ok: false, state, error: `Contract spec is too long (max ${CONTRACT_LIMITS.spec} characters).` }
  }

  const seen = new Set<string>()
  const criteria: Criterion[] = []
  for (const raw of criteriaInput) {
    const text = normalizeText(raw)
    if (!text) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (text.length > CONTRACT_LIMITS.criterion) {
      return {
        ok: false,
        state,
        error: `Criterion #${criteria.length + 1} is too long (max ${CONTRACT_LIMITS.criterion} characters).`,
      }
    }
    if (criteria.length >= CONTRACT_LIMITS.maxCriteria) {
      return { ok: false, state, error: `Too many criteria (max ${CONTRACT_LIMITS.maxCriteria}).` }
    }
    criteria.push({ id: `c${criteria.length + 1}`, text, done: false })
  }
  if (criteria.length === 0) {
    return { ok: false, state, error: "At least one acceptance criterion is required." }
  }

  const existing = getActiveContract(state, sessionID)
  if (existing && !options.replace) {
    const { done, total } = progress(existing)
    return {
      ok: false,
      state,
      error: `An active contract already exists for this session (${done}/${total} checked). Pass replace: true to replace it, or close/cancel it first.`,
    }
  }

  const now = options.now ?? Date.now()
  const contract: Contract = { sessionID, spec, criteria, createdAt: now, updatedAt: now }
  return {
    ok: true,
    state: { ...state, contracts: { ...state.contracts, [sessionID]: contract } },
    contract,
  }
}

export interface MutationResult {
  ok: boolean
  state: ContractsState
  contract?: Contract
  criterion?: Criterion
  error?: string
}

export function addCriterion(
  state: ContractsState,
  sessionID: string,
  textInput: string,
  now: number = Date.now(),
): MutationResult {
  const contract = getActiveContract(state, sessionID)
  if (!contract) return { ok: false, state, error: "No active contract for this session." }
  const text = normalizeText(textInput)
  if (!text) return { ok: false, state, error: "Criterion text is required." }
  if (text.length > CONTRACT_LIMITS.criterion) {
    return { ok: false, state, error: `Criterion is too long (max ${CONTRACT_LIMITS.criterion} characters).` }
  }
  if (contract.criteria.length >= CONTRACT_LIMITS.maxCriteria) {
    return { ok: false, state, error: `Too many criteria (max ${CONTRACT_LIMITS.maxCriteria}).` }
  }
  const duplicate = contract.criteria.findIndex(
    (criterion) => normalizeText(criterion.text).toLowerCase() === text.toLowerCase(),
  )
  if (duplicate !== -1) {
    return { ok: false, state, error: `Criterion already exists at #${duplicate + 1}.` }
  }
  const criterion: Criterion = { id: `c${contract.criteria.length + 1}`, text, done: false }
  const next: Contract = {
    ...contract,
    criteria: [...contract.criteria, criterion],
    updatedAt: now,
  }
  return {
    ok: true,
    state: { ...state, contracts: { ...state.contracts, [sessionID]: next } },
    contract: next,
    criterion,
  }
}

/**
 * Check a criterion on or off. Checking on (done = true) requires non-empty evidence of what
 * was actually verified; that is what stops "done" from becoming a rubber stamp.
 */
export function checkCriterion(
  state: ContractsState,
  sessionID: string,
  index: number,
  done: boolean,
  evidenceInput?: string,
  now: number = Date.now(),
): MutationResult {
  const contract = getActiveContract(state, sessionID)
  if (!contract) return { ok: false, state, error: "No active contract for this session." }
  if (!Number.isInteger(index) || index < 1 || index > contract.criteria.length) {
    return {
      ok: false,
      state,
      error: `Criterion #${String(index)} does not exist (the contract has ${contract.criteria.length} criteria; indexes are 1-based).`,
    }
  }
  const current = contract.criteria[index - 1]!
  let nextCriterion: Criterion
  if (done) {
    const evidence = normalizeText(evidenceInput ?? "")
    if (!evidence) {
      return {
        ok: false,
        state,
        error: `Evidence is required to check off criterion #${index}. State what was actually verified: a test, command, file, or result.`,
      }
    }
    nextCriterion = {
      ...current,
      done: true,
      evidence: cap(evidence, CONTRACT_LIMITS.evidence),
      checkedAt: now,
    }
  } else {
    nextCriterion = { id: current.id, text: current.text, done: false }
  }
  const criteria = contract.criteria.map((criterion, position) =>
    position === index - 1 ? nextCriterion : criterion,
  )
  const next: Contract = { ...contract, criteria, updatedAt: now }
  return {
    ok: true,
    state: { ...state, contracts: { ...state.contracts, [sessionID]: next } },
    contract: next,
    criterion: nextCriterion,
  }
}

export function closeContract(state: ContractsState, sessionID: string, now: number = Date.now()): MutationResult {
  const contract = getActiveContract(state, sessionID)
  if (!contract) return { ok: false, state, error: "No active contract for this session." }
  const unchecked = contract.criteria
    .map((criterion, position) => ({ criterion, position }))
    .filter(({ criterion }) => !criterion.done)
  if (unchecked.length > 0) {
    const list = unchecked.map(({ criterion, position }) => `#${position + 1} ${criterion.text}`).join("; ")
    return {
      ok: false,
      state,
      error: `Cannot close contract: ${unchecked.length} of ${contract.criteria.length} criteria are still unchecked: ${list}`,
    }
  }
  const next: Contract = { ...contract, updatedAt: now, closedAt: now }
  return {
    ok: true,
    state: { ...state, contracts: { ...state.contracts, [sessionID]: next } },
    contract: next,
  }
}

export function cancelContract(state: ContractsState, sessionID: string): MutationResult {
  const contract = getActiveContract(state, sessionID)
  if (!contract) return { ok: false, state, error: "No active contract for this session." }
  const contracts = { ...state.contracts }
  delete contracts[sessionID]
  return { ok: true, state: { ...state, contracts } }
}

export function formatContractStatus(contract: Contract): string {
  const { done, total } = progress(contract)
  const stateLabel = contract.closedAt ? "CLOSED" : "ACTIVE"
  const lines: string[] = [`Contract ${done}/${total} [${stateLabel}]`, "", "Spec:", contract.spec, "", "Criteria:"]
  contract.criteria.forEach((criterion, position) => {
    const box = criterion.done ? "x" : " "
    const evidence = criterion.done && criterion.evidence ? ` — evidence: ${criterion.evidence}` : ""
    lines.push(`- [${box}] ${position + 1}. ${criterion.text}${evidence}`)
  })
  return lines.join("\n")
}

/**
 * Build the system-prompt block for an active contract. Stays under injectChars; if a huge
 * spec or many criteria overflow, the checklist says how many lines were omitted.
 */
export function formatContractForContext(contract: Contract): string {
  const { done, total } = progress(contract)
  const header = [
    "## Active contract (Forge)",
    "Do not claim the task is complete while any acceptance criterion below is unchecked. Verify each criterion with real evidence (tests, command output, file path, result) and record it with the `forge_contract` tool (action \"check\", with `done: true` and non-empty `evidence`). Call action \"close\" only after every criterion is checked. If the user changes scope, update the contract explicitly.",
    "",
  ].join("\n")
  const meta = `Progress: ${done}/${total} checked\nSpec:\n${contract.spec}\n\nCriteria:\n`
  const lines: string[] = []
  let used = header.length + meta.length
  let omitted = 0
  for (let position = 0; position < contract.criteria.length; position++) {
    const criterion = contract.criteria[position]!
    const box = criterion.done ? "x" : " "
    const evidence = criterion.done && criterion.evidence ? ` — evidence: ${criterion.evidence}` : ""
    const line = `- [${box}] ${position + 1}. ${criterion.text}${evidence}`
    if (used + line.length + 1 > CONTRACT_LIMITS.injectChars) {
      omitted = contract.criteria.length - position
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  const tail = omitted > 0 ? `\n(${omitted} more criteria omitted here; use forge_contract action "status" to see them.)` : ""
  return `${header}${meta}${lines.join("\n")}${tail}`
}
