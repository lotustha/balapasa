import { getEmailConfig } from '@/lib/email'
import { listEventSummaries, getActiveVariantId, getEvent, type EventId } from '@/lib/emails/registry'
import { enrichEvent, maskApiKey } from '@/lib/admin-summaries'

/** Email event list with the active variant of each, plus the Resend config with the key masked. */
export async function getEmailsOverview() {
  const config = await getEmailConfig()
  const events = await Promise.all(listEventSummaries().map(async e => {
    const activeId = await getActiveVariantId(e.id as EventId)
    return enrichEvent(e, activeId, getEvent(e.id as EventId).variants)
  }))
  return {
    events,
    config: {
      from: config.from,
      replyTo: config.replyTo ?? '',
      apiKeyConfigured: !!config.apiKey,
      apiKeyMasked: maskApiKey(config.apiKey),
    },
  }
}
