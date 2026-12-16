// One change to a store-credit wallet, worked out from the balance read under the wallet's row lock
// (adjustCreditTx in src/lib/store-credit.ts). No imports, so credit-move.test.mjs loads it under plain
// node. Integer paisa inside; rupees in and out, as stored.
//
// The balance is floored at 0, and `applied` is the change actually made, so a ledger row's amount
// and balanceAfter always agree.

export function creditMove(balance: number, amount: number): { newBalance: number; applied: number } {
  const before = Math.round((Number.isFinite(balance) ? balance : 0) * 100)
  const delta = Math.round((Number.isFinite(amount) ? amount : 0) * 100)
  const after = Math.max(0, before + delta)
  return { newBalance: after / 100, applied: (after - before) / 100 }
}

/** Moves applied one after another, as the row lock makes them run: each starts from the last result. */
export function applyInTurn(balance: number, amounts: number[]): { balance: number; applied: number[] } {
  const applied: number[] = []
  let b = balance
  for (const a of amounts) {
    const m = creditMove(b, a)
    applied.push(m.applied)
    b = m.newBalance
  }
  return { balance: b, applied }
}
