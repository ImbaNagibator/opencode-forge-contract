import assert from "node:assert/strict"
import { test } from "node:test"
import {
  addCriterion,
  cancelContract,
  checkCriterion,
  closeContract,
  emptyContracts,
  formatContractForContext,
  formatContractStatus,
  getActiveContract,
  openContract,
  progress,
} from "../src/contract.ts"

function opened() {
  const result = openContract(
    emptyContracts(),
    "ses_1",
    "Add a dark mode toggle to the settings page.",
    ["Toggle persists after reload", "`npm test` passes", "Button is keyboard accessible"],
    { now: 1000 },
  )
  assert.equal(result.ok, true)
  assert.ok(result.contract)
  return result
}

test("openContract validates and normalizes criteria", () => {
  const result = openContract(
    emptyContracts(),
    "ses_1",
    "  Ship the feature  ",
    ["  Works  ", "works", "", "Is documented"],
    { now: 10 },
  )
  assert.equal(result.ok, true)
  assert.equal(result.contract?.spec, "Ship the feature")
  assert.deepEqual(
    result.contract?.criteria.map((criterion) => criterion.text),
    ["Works", "Is documented"],
  )
  assert.equal(getActiveContract(result.state, "ses_1")?.sessionID, "ses_1")
})

test("openContract rejects missing spec or criteria", () => {
  assert.equal(openContract(emptyContracts(), "s", "  ", ["x"]).ok, false)
  assert.equal(openContract(emptyContracts(), "s", "spec", []).ok, false)
  assert.equal(openContract(emptyContracts(), "s", "spec", ["  "]).ok, false)
})

test("openContract refuses to replace an active contract without replace: true", () => {
  const first = opened()
  const second = openContract(first.state, "ses_1", "Other spec", ["Other"], { now: 2000 })
  assert.equal(second.ok, false)
  assert.match(second.error ?? "", /active contract already exists/i)
  assert.equal(getActiveContract(second.state, "ses_1")?.spec, first.contract?.spec)

  const replaced = openContract(first.state, "ses_1", "Other spec", ["Other"], { replace: true, now: 2000 })
  assert.equal(replaced.ok, true)
  assert.equal(replaced.contract?.spec, "Other spec")
})

test("contracts are scoped per session", () => {
  const first = opened()
  assert.equal(getActiveContract(first.state, "ses_other"), undefined)
})

test("checkCriterion requires non-empty evidence", () => {
  const { state } = opened()
  const missing = checkCriterion(state, "ses_1", 1, true, "   ", 2000)
  assert.equal(missing.ok, false)
  assert.match(missing.error ?? "", /evidence is required/i)
  assert.equal(getActiveContract(missing.state, "ses_1")?.criteria[0]?.done, false)

  const checked = checkCriterion(state, "ses_1", 1, true, "Header actions menu, Hard reload", 2000)
  assert.equal(checked.ok, true)
  assert.deepEqual(checked.contract?.criteria[0], {
    id: "c1",
    text: "Toggle persists after reload",
    done: true,
    evidence: "Header actions menu, Hard reload",
    checkedAt: 2000,
  })
})

test("checkCriterion rejects invalid indexes", () => {
  const { state } = opened()
  assert.equal(checkCriterion(state, "ses_1", 0, true, "x").ok, false)
  assert.equal(checkCriterion(state, "ses_1", 9, true, "x").ok, false)
  assert.equal(checkCriterion(state, "ses_1", 1.5, true, "x").ok, false)
})

test("unchecking clears evidence and checkedAt", () => {
  const { state } = opened()
  const checked = checkCriterion(state, "ses_1", 2, true, "npm test: 12 passed", 2000).state
  const unchecked = checkCriterion(checked, "ses_1", 2, false, undefined, 3000)
  assert.equal(unchecked.ok, true)
  assert.deepEqual(unchecked.contract?.criteria[1], { id: "c2", text: "`npm test` passes", done: false })
})

test("addCriterion appends, deduplicates and requires an active contract", () => {
  const { state } = opened()
  const added = addCriterion(state, "ses_1", "Works on mobile too", 2000)
  assert.equal(added.ok, true)
  assert.equal(added.contract?.criteria.length, 4)
  assert.equal(added.contract?.criteria[3]?.id, "c4")

  const duplicate = addCriterion(added.state, "ses_1", " works   on MOBILE too ", 2001)
  assert.equal(duplicate.ok, false)
  assert.match(duplicate.error ?? "", /already exists/i)

  const noContract = addCriterion(emptyContracts(), "ses_1", "x")
  assert.equal(noContract.ok, false)
})

test("closeContract is blocked until every criterion is checked", () => {
  let state = opened().state
  state = checkCriterion(state, "ses_1", 1, true, "Manual check", 2000).state
  const blocked = closeContract(state, "ses_1", 3000)
  assert.equal(blocked.ok, false)
  assert.match(blocked.error ?? "", /2 of 3 criteria are still unchecked/i)
  assert.match(blocked.error ?? "", /#2/)
  assert.equal(getActiveContract(blocked.state, "ses_1") !== undefined, true)

  state = checkCriterion(state, "ses_1", 2, true, "npm test: 12 passed", 3000).state
  state = checkCriterion(state, "ses_1", 3, true, "Tab to the button, Space toggles", 3000).state
  const closed = closeContract(state, "ses_1", 4000)
  assert.equal(closed.ok, true)
  assert.equal(closed.contract?.closedAt, 4000)
  assert.equal(getActiveContract(closed.state, "ses_1"), undefined)
})

test("cancelContract removes the active contract", () => {
  const { state } = opened()
  const cancelled = cancelContract(state, "ses_1")
  assert.equal(cancelled.ok, true)
  assert.equal(getActiveContract(cancelled.state, "ses_1"), undefined)
  assert.equal(formatContractForContext(opened().contract!).includes("Active contract"), true)
})

test("progress and status reflect checked criteria", () => {
  const { state, contract } = opened()
  const checked = checkCriterion(state, "ses_1", 2, true, "npm test: 12 passed", 2000).contract!
  assert.deepEqual(progress(checked), { done: 1, total: 3 })
  const status = formatContractStatus(checked)
  assert.match(status, /Contract 1\/3 \[ACTIVE\]/)
  assert.match(status, /- \[ \] 1\. Toggle persists after reload/)
  assert.match(status, /- \[x\] 2\. `npm test` passes — evidence: npm test: 12 passed/)
  assert.equal(formatContractStatus(contract!).includes("[ACTIVE]"), true)
})

test("context block carries criteria, evidence and the completion rule", () => {
  const { state } = opened()
  const checked = checkCriterion(state, "ses_1", 2, true, "npm test: 12 passed", 2000).contract!
  const block = formatContractForContext(checked)
  assert.match(block, /Active contract \(Forge\)/)
  assert.match(block, /Do not claim the task is complete/)
  assert.match(block, /Progress: 1\/3 checked/)
  assert.match(block, /- \[x\] 2\. `npm test` passes — evidence: npm test: 12 passed/)
  assert.match(block, /- \[ \] 3\. Button is keyboard accessible/)
})

test("context block notes criteria omitted by the size limit", () => {
  const criteria = Array.from({ length: 30 }, (_, index) => `Criterion ${index + 1} ${"x".repeat(180)}`)
  const openedLong = openContract(emptyContracts(), "s", "Spec", criteria)
  assert.equal(openedLong.ok, true)
  const block = formatContractForContext(openedLong.contract!)
  assert.match(block, /more criteria omitted|more criterion omitted/)
  assert.ok(block.length <= 4200, `block length ${block.length}`)
})
