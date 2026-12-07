// Pick & Drop timestamps arrive as "MM-DD-YYYY HH:mm:ss" in Nepal time (UTC+05:45).
// Pure: no imports, so node:test can load it directly.
const NEPAL_OFFSET = '+05:45'

export function parsePndTimestamp(s: string | null | undefined): Date | null {
  if (!s) return null
  const m = s.trim().match(/^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/)
  const d = m
    ? new Date(`${m[3]}-${m[1]}-${m[2]}T${m[4]}:${m[5]}:${m[6]}${NEPAL_OFFSET}`)
    : new Date(s)
  return isNaN(d.getTime()) ? null : d
}
