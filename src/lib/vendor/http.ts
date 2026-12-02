// Small helpers shared by the /api/vendor routes.

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; status: number }

/** A lib result as a JSON response. */
export function respond<T>(result: Result<T>, okStatus = 200): Response {
  return result.ok ? Response.json(result.data ?? { success: true }, { status: okStatus }) : Response.json({ error: result.error }, { status: result.status })
}

/** The request body as an object; {} when it is missing or not JSON. */
export async function body(req: Request): Promise<Record<string, unknown>> {
  const parsed = await req.json().catch(() => null)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
}

// One answer for "not yours" and "does not exist", so an id cannot be probed for.
export const notFound = () => Response.json({ error: 'Not found' }, { status: 404 })

/** A caller who may enter the panel but lacks the ability. */
export const forbidden = () => Response.json({ error: 'Forbidden' }, { status: 403 })
