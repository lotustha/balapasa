/**
 * The pure half of the checkout characterization: what a record looks like once everything that
 * changes from run to run is taken out of it, and how two records are compared. No imports.
 *
 * A raw record is { known, scenarios: [...] }. `known` maps every value the run created and can
 * name (an order id, an order code, a customer id) to a label; normalize() puts the label in its
 * place wherever the value appears, also inside mail html and courier request bodies, so two runs
 * of the same code give the same record. A delivery charge, a total or a stock change is never
 * normalized: they come from the code and the fake courier, and are the same every run.
 */

const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]+/g
const ISO_TIME = /\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?/g
// Columns whose value is a time or a fresh id on every run.
const TIME_KEY = /(?:At|_at|Time|_time|^at|^time|^date|^day|expires|^iat|^exp)$/
// Also the credentials the app sends a courier (the fake keeps request bodies): never written to a record.
const SECRET_KEY = /^(?:signature|token|access_token|pidx|transaction_uuid_signature|sid|client_id|client_secret|username|password|api_key|api_secret|apikey|apisecret|secret)$/i

function placeholder(label) {
  return label.includes('<') ? label : `<${label}>`
}

/** Every known value and its placeholder, longest first, so a value inside another is not cut. */
function replacements(known = {}) {
  const pairs = []
  for (const [value, label] of Object.entries(known)) {
    if (typeof value !== 'string' || value === '') continue
    const to = placeholder(label)
    pairs.push([value, to])
    // An order's short form, as in "Order K7X2M9Q4" in an inventory log or a mail.
    if (value.length >= 20 && /^[a-z0-9]+$/.test(value)) {
      const short = to.replace(/>$/, '-short>')
      pairs.push([value.slice(0, 8).toUpperCase(), short], [value.slice(0, 8), short])
    }
  }
  return pairs.sort((a, b) => b[0].length - a[0].length)
}

function scrub(text, pairs) {
  let out = text
  for (const [from, to] of pairs) out = out.split(from).join(to)
  return out.replace(JWT, '<jwt>').replace(ISO_TIME, '<time>')
}

function walk(value, pairs, key = '') {
  if (Array.isArray(value)) return value.map(v => walk(v, pairs, key))
  if (value && typeof value === 'object') {
    const out = {}
    for (const k of Object.keys(value).sort()) {
      const v = value[k]
      if (k === 'id' && typeof v === 'string') {
        const hit = pairs.find(([from]) => from === v)
        out[k] = hit ? hit[1] : (v.startsWith('<') ? v : '<id>')
      } else if (TIME_KEY.test(k) && v !== null && v !== undefined && typeof v !== 'object') {
        out[k] = '<time>'
      } else if (SECRET_KEY.test(k) && typeof v === 'string' && v !== '') {
        out[k] = '<secret>'
      } else {
        out[k] = walk(v, pairs, k)
      }
    }
    return out
  }
  if (typeof value === 'string') return scrub(value, pairs)
  return value
}

const mailKey = m => `${m.event ?? ''}\u0000${JSON.stringify(m.to)}\u0000${m.subject ?? ''}\u0000${m.html ?? ''}`

/** The record with ids, codes, tokens and times replaced, keys sorted and mails in a fixed order. Idempotent. */
export function normalize(record) {
  const pairs = replacements(record.known)
  const rest = { ...record }
  delete rest.known
  const out = walk(rest, pairs)
  for (const s of out.scenarios ?? []) {
    if (Array.isArray(s.mails)) s.mails.sort((a, b) => (mailKey(a) < mailKey(b) ? -1 : mailKey(a) > mailKey(b) ? 1 : 0))
  }
  return out
}

/** Rows read from the database: a column they gain is information while it is null. */
const ROW_PATH = /(?:\b(?:orders|items|inventoryLogs|statusLogs|dayRows|ledger|rows|addresses)\[\d+\]|\.(?:profile|address|order|row))$/

const show = v => {
  const s = JSON.stringify(v)
  return s === undefined ? 'nothing' : (s.length > 300 ? `${s.slice(0, 300)}...` : s)
}

function diff(a, b, path, out) {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      const as = a.map(x => JSON.stringify(x)), bs = b.map(x => JSON.stringify(x))
      const onlyA = a.filter((_, i) => !bs.includes(as[i])), onlyB = b.filter((_, i) => !as.includes(bs[i]))
      out.push(`${path}: ${a.length} → ${b.length} entries; only before: ${show(onlyA)}; only after: ${show(onlyB)}`)
      return
    }
    a.forEach((x, i) => diff(x, b[i], `${path}[${i}]`, out))
    return
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a)) {
        if (b[k] === null && ROW_PATH.test(path)) out.push(`info: ${path}.${k}: a new column, null`)
        else out.push(`${path}.${k}: added, ${show(b[k])}`)
      } else if (!(k in b)) {
        out.push(`${path}.${k}: removed, was ${show(a[k])}`)
      } else {
        diff(a[k], b[k], `${path}.${k}`, out)
      }
    }
    return
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${path}: ${show(a)} → ${show(b)}`)
}

/** The order columns vendor selling adds, null on every house order for the whole plan. */
const PACKAGE_COLUMNS = ['shopId', 'checkoutId', 'packageNo', 'packageCount']
const isOrderRow = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && 'paymentMethod' in v && 'createdAt' in v

/**
 * Some staff answers are the whole order row (GET /api/admin/orders/[id], the admin PATCH). Such an
 * answer gains the package columns with the schema. While a column is null there it is information,
 * like on a row read from the database; the after scenario is returned without it. The checkout's
 * own answer is built by hand, is not an order row, and stays strict.
 */
function rowAnswerColumns(sa, sb, path, out) {
  if (!isOrderRow(sa.answer) || !isOrderRow(sb.answer)) return sb
  const gained = PACKAGE_COLUMNS.filter(k => !(k in sa.answer) && k in sb.answer && sb.answer[k] === null)
  if (!gained.length) return sb
  for (const k of gained) out.push(`info: ${path}.answer.${k}: a new column, null`)
  const answer = Object.fromEntries(Object.entries(sb.answer).filter(([k]) => !gained.includes(k)))
  const keys = Array.isArray(sb.keys) && Array.isArray(sa.keys)
    ? sb.keys.filter(k => !(gained.includes(k) && !sa.keys.includes(k)))
    : sb.keys
  return { ...sb, answer, keys }
}

/**
 * Every difference between two records, one line each, naming its scenario. Lines that start
 * "info:" are not differences: a column a later task adds that is still null on a house row.
 */
export function compareRecords(before, after) {
  const a = normalize(before), b = normalize(after)
  const out = []
  const byName = r => new Map((r.scenarios ?? []).map(s => [s.name, s]))
  const sa = byName(a), sb = byName(b)
  for (const [name, s] of sa) {
    if (!sb.has(name)) { out.push(`scenario ${name}: missing from the after run`); continue }
    diff(s, rowAnswerColumns(s, sb.get(name), `scenario ${name}`, out), `scenario ${name}`, out)
  }
  for (const name of sb.keys()) if (!sa.has(name)) out.push(`scenario ${name}: new in the after run`)
  return out
}

/** Each mail a scenario declares and the run did not capture. A record with any is a failed run. */
export function missingMails(record) {
  const out = []
  for (const s of record.scenarios ?? []) {
    for (const event of s.mustMail ?? []) {
      if (!(s.mails ?? []).some(m => m.event === event)) out.push(`scenario ${s.name}: no ${event} mail was captured`)
    }
  }
  return out
}
