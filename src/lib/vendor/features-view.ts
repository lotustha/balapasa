// What the admin's Features card says about one shop's switches. Pure: no imports, so
// `node --test` loads it and the browser bundle gets no server code. The rules themselves
// (what may be switched, what switching off takes with it) are features.ts, enforced by the server;
// this file only words what the admin route sent.

/** One feature as GET /api/admin/shops/<shopId>/features sends it. */
export interface FeatureRow {
  key: string
  group: string
  label: string
  /** The admin's one-line description. */
  description: string
  dependsOn: string | null
  built: boolean
  /** The stored switch, before a pause or a ban is counted. */
  enabled: boolean
  pausedReason: string | null
  note: string | null
  setByName: string | null
  setAt: string | null
}

/** One change as the same route sends it, newest first. */
export interface FeatureChangeRow {
  key: string
  enabled: boolean
  actorName: string | null
  createdAt: string
}

export const GROUP_ORDER: readonly string[] = ['Catalog', 'Daraz', 'Selling tools', 'Website']

export const PAUSED_WORDS = 'Paused: plan not paid'

/** "15 Dec 2026". */
export function dayWords(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** The rows under their group headings, in the card's order. A group with no row is left out. */
export function groupFeatures(features: readonly FeatureRow[]): { group: string; rows: FeatureRow[] }[] {
  return GROUP_ORDER
    .map(group => ({ group, rows: features.filter(f => f.group === group) }))
    .filter(g => g.rows.length > 0)
}

export interface RowState {
  /** The feature does not exist yet: tagged "Coming". */
  coming: boolean
  /** "Needs {dependency label}" while the dependency is off. */
  needs: string | null
  /** PAUSED_WORDS while the row is paused. */
  paused: string | null
  /** "Turned on by {name}, {date}" while the switch is on. */
  setLine: string | null
  /** The switch cannot be pressed. A switch that is on can always be switched off. */
  disabled: boolean
}

export function rowState(row: FeatureRow, all: readonly FeatureRow[]): RowState {
  const dependency = row.dependsOn ? all.find(f => f.key === row.dependsOn) ?? null : null
  const dependencyOff = row.dependsOn !== null && !dependency?.enabled
  return {
    coming: !row.built,
    needs: dependencyOff ? `Needs ${dependency?.label ?? row.dependsOn}` : null,
    paused: row.pausedReason ? PAUSED_WORDS : null,
    setLine: row.enabled ? `Turned on by ${row.setByName ?? 'an admin'}${row.setAt ? `, ${dayWords(row.setAt)}` : ''}` : null,
    disabled: !row.enabled && (!row.built || dependencyOff),
  }
}

/** The keys whose stored switch is on. */
export function enabledKeys(features: readonly FeatureRow[]): Set<string> {
  return new Set(features.filter(f => f.enabled).map(f => f.key))
}

/** "A", "A and B", "A, B and C". */
export function joinLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? ''
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

/**
 * What to say after a switch was pressed: the feature and the shop, then every other feature that
 * was on before and is off now (the dependents the server switched off with it).
 */
export function changeMessage(
  shopName: string, key: string, enabled: boolean,
  before: readonly FeatureRow[], after: readonly FeatureRow[],
): string {
  const label = after.find(f => f.key === key)?.label ?? before.find(f => f.key === key)?.label ?? key
  const said = `${label} is ${enabled ? 'on' : 'off'} for ${shopName}.`
  const stillOn = enabledKeys(after)
  const dropped = before.filter(f => f.enabled && f.key !== key && !stillOn.has(f.key)).map(f => f.label)
  if (!dropped.length) return said
  return `${said} ${joinLabels(dropped)} ${dropped.length === 1 ? 'was' : 'were'} turned off too.`
}

/** "{name} turned {label} on, {date}". A key the list no longer knows is shown as it is stored. */
export function historyLine(change: FeatureChangeRow, features: readonly FeatureRow[]): string {
  const label = features.find(f => f.key === change.key)?.label ?? change.key
  return `${change.actorName ?? 'An admin'} turned ${label} ${change.enabled ? 'on' : 'off'}, ${dayWords(change.createdAt)}`
}
