'use client'

import './chat.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { MessageCircle, X } from 'lucide-react'
import { getStoreConfig } from '@/lib/client-cache'
import { useProductContext } from '@/context/ProductContext'
import { useTheme } from '@/components/theme/ThemeProvider'
import type { ChatMessage } from '@/lib/app-chat'
import ChatThread from './ChatThread'
import ChatComposer from './ChatComposer'
import ChatDetailsForm, { type ChatDetails } from './ChatDetailsForm'
import ChatWhatsAppOffer from './ChatWhatsAppOffer'
import {
  floatBottom, hasUnreadReply, mergeMessages, newClientId, newestOrderSummary, newestQuickReplies, CHANGE_ORDER_TEXT, CONFIRM_ORDER_TEXT, nextPollDelay, pollCursor,
  settleArrived, settleSent, showChat, timeoutSignal, type Pending,
} from './chat-view'

// The website chat bubble: drawn only when the public store config (already loaded for the
// WhatsApp button) has CHATBOT_WEB on, so a page view with it off costs no request. It talks to
// /api/chat; a signed-out visitor's thread is known to the server by an httpOnly cookie alone.

const THREAD_FLAG = 'bp_chat_thread' // this browser has a chat (details given): poll for replies while closed
const SEEN_KEY = 'bp_chat_seen'      // the newest message time this browser has shown
const TOO_FAST = "You're sending messages too quickly. Please wait a moment."
const TIMEOUT_MS = 15_000 // a request that hangs this long counts as failed (a send then offers Retry)
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {}
}
function read(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}

// whatsapp: the shop's WhatsApp digits (WHATSAPP_NUMBER), or null when none is set.
interface Config { name: string; greeting: string; whatsapp: string | null }

export default function ChatBubble() {
  const pathname = usePathname()
  const { stickyBarVisible } = useProductContext()
  const market = useTheme().shell === 'marketplace'
  const [config, setConfig] = useState<Config | null>(null)
  const [shown, setShown] = useState<Record<string, unknown> | null>(null)
  const [isMd, setIsMd] = useState(false)
  const [narrow, setNarrow] = useState(false) // under 640px: the panel is a full-screen, modal sheet
  const [hidden, setHidden] = useState(false)

  const [open, setOpen] = useState(false)
  const [unread, setUnread] = useState(false)
  const [enabled, setEnabled] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [signedIn, setSignedIn] = useState(false)
  /** No chat yet (or its WhatsApp link went stale): the details form shows in place of the message box. */
  const [needsDetails, setNeedsDetails] = useState(false)
  /** A signed-in customer's profile details, to fill the form with. */
  const [details, setDetails] = useState<ChatDetails | null>(null)
  /** The thread shown is the customer's WhatsApp thread. */
  const [linked, setLinked] = useState(false)
  /** The still-valid offer to carry on in WhatsApp. */
  const [whatsapp, setWhatsapp] = useState<{ code: string; url: string } | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  /** The server says the bot is writing a reply: dots in the thread, quicker polls. */
  const [botTyping, setBotTyping] = useState(false)
  const [pending, setPending] = useState<Pending[]>([])
  const [text, setText] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [sendTick, setSendTick] = useState(0)

  const fabRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const detailsRef = useRef<HTMLInputElement>(null) // the details form's first field
  const logRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<ChatMessage[]>([])
  const pendingRef = useRef<Pending[]>([])
  // Saved messages that already settled a send (its POST answered, or a failed send was matched
  // to it): never used to settle another one, so two identical sends are told apart.
  const claimed = useRef(new Set<string>())
  const retrying = useRef(new Set<string>()) // Retry of a message without a client id does its own check for these
  const openRef = useRef(false)
  const gen = useRef(0)          // bumped by "Start a new chat": older responses are dropped
  const pollGen = useRef(0)      // bumped on close as well: a load still on its way is dropped
  const knownSignedIn = useRef<boolean | null>(null)
  const knownLinked = useRef<boolean | null>(null)
  const pollRef = useRef<((full: boolean) => Promise<ChatMessage[] | null>) | null>(null)
  const inflight = useRef(false)
  const lastSend = useRef(-Infinity)
  const seq = useRef(0)
  const wasOpen = useRef(false)
  useEffect(() => { messagesRef.current = messages }, [messages])
  useEffect(() => { pendingRef.current = pending }, [pending])
  useEffect(() => { openRef.current = open }, [open])

  useEffect(() => {
    getStoreConfig().then((d) => {
      setShown(d)
      setConfig({
        name: String(d.CHATBOT_NAME ?? '') || 'Bala Pasa Assistant',
        greeting: String(d.CHATBOT_GREETING ?? ''),
        whatsapp: ((n) => (n.length >= 8 ? n : null))(String(d.WHATSAPP_NUMBER ?? '').replace(/\D/g, '')),
      })
    }).catch(() => {})
  }, [])

  const show = showChat(shown as Parameters<typeof showChat>[0], pathname)

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const sm = window.matchMedia('(min-width: 640px)')
    const update = () => { setIsMd(mq.matches); setNarrow(!sm.matches) }
    update()
    mq.addEventListener('change', update)
    sm.addEventListener('change', update)
    const vis = () => setHidden(document.hidden)
    vis()
    document.addEventListener('visibilitychange', vis)
    return () => {
      mq.removeEventListener('change', update)
      sm.removeEventListener('change', update)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [])

  /** One poll. `force` runs it even while another is on its way (Retry's check). The messages it got, or null. */
  const poll = useCallback(async (full: boolean, force = false): Promise<ChatMessage[] | null> => {
    if (inflight.current && !full && !force) return null
    inflight.current = true
    const g = pollGen.current
    const limit = timeoutSignal(TIMEOUT_MS)
    try {
      const after = full ? null : pollCursor(messagesRef.current) ?? (openRef.current ? null : read(SEEN_KEY))
      const res = await fetch(after ? `/api/chat?after=${encodeURIComponent(after)}` : '/api/chat', {
        cache: 'no-store', signal: limit.signal,
      })
      if (!res.ok || g !== pollGen.current) return null
      const d = await res.json() as {
        enabled?: boolean; signedIn?: boolean; needsDetails?: boolean; details?: ChatDetails | null; linked?: boolean
        whatsapp?: { code: string; url: string } | null; messages?: ChatMessage[]; botTyping?: boolean
      }
      if (g !== pollGen.current) return null
      if (d.enabled === false) { setEnabled(false); return null }
      setEnabled(true)
      // Someone signed in or out in this tab (a client-side navigation keeps this component):
      // nothing of the other person's chat stays, and this answer is for the new one only.
      const nowSignedIn = !!d.signedIn
      if (knownSignedIn.current !== null && knownSignedIn.current !== nowSignedIn) {
        gen.current++
        pollGen.current++
        claimed.current.clear()
        knownSignedIn.current = nowSignedIn
        store(THREAD_FLAG, null)
        store(SEEN_KEY, null)
        setMessages([])
        setPending([])
        setText('')
        setNotice(null)
        setUnread(false)
        setLoaded(false)
        setWhatsapp(null)
        setLinked(false)
        knownLinked.current = null
        // A full load is already the new person's whole thread: it is shown below. A poll for
        // what is newer is not, and the next poll loads it in full.
        if (!full) {
          setSignedIn(nowSignedIn)
          setNeedsDetails(!!d.needsDetails)
          setDetails(d.details ?? null)
          return null
        }
      }
      knownSignedIn.current = nowSignedIn
      setSignedIn(nowSignedIn)
      const nowNeedsDetails = !!d.needsDetails
      setNeedsDetails(nowNeedsDetails)
      setDetails(d.details ?? null)
      setWhatsapp(d.whatsapp ?? null)
      setBotTyping(d.botTyping === true)
      // The thread shown changed (linked to WhatsApp, or the link ended): its history is not all
      // newer than the cursor, so the thread is loaded again in full rather than merged.
      const nowLinked = !!d.linked
      const linkChanged = knownLinked.current !== null && knownLinked.current !== nowLinked
      knownLinked.current = nowLinked
      setLinked(nowLinked)
      if (linkChanged && !full) {
        setMessages([])
        setLoaded(false)
        if (openRef.current) setTimeout(() => void pollRef.current?.(true), 0)
        return null
      }
      // The form is back (the cookie is gone, or the link went stale): the old thread leaves the screen.
      if (nowNeedsDetails && !full && (messagesRef.current.length || pendingRef.current.length)) {
        setMessages([])
        setPending([])
      }
      // The cookie is gone (expired, or cleared elsewhere): nothing to poll for while closed.
      if (nowNeedsDetails) store(THREAD_FLAG, null)
      if (full) setLoaded(true)
      const got = Array.isArray(d.messages) ? d.messages : []
      // A thread with messages: look for replies while closed too.
      if (full && !nowNeedsDetails && got.length) store(THREAD_FLAG, '1')
      if (got.length || full) {
        setMessages((m) => full ? got : mergeMessages(m, got))
        if (!openRef.current && hasUnreadReply(got, read(SEEN_KEY))) setUnread(true)
        // A send that failed on the way back but did reach us: its "Not sent. Retry" goes.
        const settled = settleArrived(pendingRef.current, [...messagesRef.current, ...got], [...claimed.current],
          (p) => p.status === 'failed' && !retrying.current.has(p.localId))
        if (settled.length) {
          for (const x of settled) claimed.current.add(x.messageId)
          const gone = new Set(settled.map((x) => x.localId))
          setPending((ps) => ps.filter((p) => !gone.has(p.localId)))
        }
      }
      return got
    } catch {
      // Offline, a blip or a timeout: the next poll tries again.
      return null
    } finally {
      limit.clear()
      inflight.current = false
    }
  }, [])
  useEffect(() => { pollRef.current = poll }, [poll])

  // Closed with a thread: look once now for a reply that came while away (then every 30s).
  useEffect(() => {
    if (!show || hidden || !read(THREAD_FLAG)) return
    const t = setTimeout(() => void poll(false), 0)
    return () => clearTimeout(t)
  }, [show, hidden, poll])

  // The polling rhythm (chat-view's nextPollDelay), rescheduled after each poll and each send.
  useEffect(() => {
    if (!show || !enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const schedule = () => {
      const delay = nextPollDelay({
        open, hasThread: !!read(THREAD_FLAG), hidden, msSinceSend: Date.now() - lastSend.current, botTyping,
        offerWaiting: !!whatsapp && !linked,
      })
      if (delay === null || stopped) return
      timer = setTimeout(async () => {
        await poll(open && !loaded)
        if (!stopped) schedule()
      }, delay)
    }
    schedule()
    return () => { stopped = true; clearTimeout(timer) }
  }, [show, enabled, open, hidden, loaded, sendTick, poll, botTyping, whatsapp, linked])

  // While open: everything shown is seen, and the newest stays in view.
  useEffect(() => {
    if (!open) return
    const newest = pollCursor(messages)
    if (newest) store(SEEN_KEY, newest)
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [open, messages, pending])

  // Focus: the message box (or the details form) on open, the button again on close.
  useEffect(() => {
    if (open) {
      (needsDetails ? detailsRef.current : inputRef.current)?.focus()
    } else if (wasOpen.current) {
      fabRef.current?.focus()
    }
    wasOpen.current = open
    // Only when opening or closing, not as the details form comes and goes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Once the first load says details are needed, the form's first field takes the focus from the message box.
  useEffect(() => {
    if (!open || !needsDetails) return
    const active = document.activeElement
    if (!active || active === document.body || active === inputRef.current) detailsRef.current?.focus()
  }, [open, needsDetails])

  // The full-screen sheet on a phone: the page behind does not scroll (re-checked as the window changes).
  useEffect(() => {
    if (!open || !narrow) return
    const root = document.documentElement
    const before = root.style.overflow
    root.style.overflow = 'hidden'
    return () => { root.style.overflow = before }
  }, [open, narrow])

  // Leaving for checkout (or the store closing) closes the panel the way the close button does.
  const [prevShow, setPrevShow] = useState(show)
  if (show !== prevShow) {
    setPrevShow(show)
    if (!show) {
      setConfirmReset(false)
      setOpen(false)
      setLoaded(false)
      setMessages([])
    }
  }
  // ...and a load still on its way is dropped.
  useEffect(() => {
    if (!show) pollGen.current++
  }, [show])

  async function send(body: string, retry?: Pending, fromComposer = false) {
    const t = body.trim()
    if (!t || t.length > 2000) return
    if (needsDetails) return
    const localId = retry?.localId ?? `local-${++seq.current}`
    // One id per message, the same on every retry: the server stores it once, and answers a repeat
    // with the message it already has, so a retry after a lost answer never doubles or loses it.
    const clientId = retry ? retry.clientId : newClientId(crypto.getRandomValues(new Uint8Array(16)))
    const g = gen.current
    const drop = () => setPending((p) => p.filter((x) => x.localId !== localId))
    const restore = () => setText((cur) => cur || t)
    if (retry) {
      setPending((p) => p.map((x) => x.localId === localId ? { ...x, status: 'sending' } : x))
    }
    if (retry && !retry.clientId) {
      // No client id (the old way): the first try may have reached us with only its answer lost,
      // so look before sending again.
      retrying.current.add(localId)
      const got = await poll(false, true)
      retrying.current.delete(localId)
      if (g !== gen.current) return
      const hit = settleArrived(pendingRef.current, [...messagesRef.current, ...(got ?? [])], [...claimed.current],
        (p) => p.localId === localId)
      if (hit.length) { claimed.current.add(hit[0].messageId); drop(); return }
    } else if (!retry) {
      setPending((p) => [...p, { localId, text: t, status: 'sending', cursorAtSend: pollCursor(messagesRef.current), clientId }])
      if (fromComposer) setText('')
    }
    setNotice(null)
    lastSend.current = Date.now()
    setSendTick((n) => n + 1)
    const limit = timeoutSignal(TIMEOUT_MS)
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: t, clientId }),
        signal: limit.signal,
      })
      if (g !== gen.current) return
      const d = await res.json().catch(() => ({})) as { message?: ChatMessage; error?: string; needsDetails?: boolean }
      if (g !== gen.current) return
      if (res.ok && d.message) {
        const message = d.message
        claimed.current.add(message.id)
        setMessages((m) => settleSent({ messages: m, pending: [] }, localId, message).messages)
        drop()
        store(THREAD_FLAG, '1')
        lastSend.current = Date.now()
        setSendTick((n) => n + 1)
        return
      }
      if (res.status === 503) { drop(); restore(); setEnabled(false); return }
      if (res.status === 429) { drop(); restore(); setNotice(TOO_FAST); return }
      if (res.status === 400) {
        drop(); restore()
        if (d.needsDetails) {
          store(THREAD_FLAG, null)
          setMessages([])
          setPending([])
          setWhatsapp(null)
          setLinked(false)
          setNeedsDetails(true)
          requestAnimationFrame(() => detailsRef.current?.focus())
        } else {
          setNotice(d.error ?? 'That message could not be sent.')
        }
        return
      }
      setPending((p) => p.map((x) => x.localId === localId ? { ...x, status: 'failed' } : x))
    } catch {
      if (g !== gen.current) return
      setPending((p) => p.map((x) => x.localId === localId ? { ...x, status: 'failed' } : x))
    } finally {
      limit.clear()
    }
  }

  async function startNewChat() {
    try {
      const res = await fetch('/api/chat', { method: 'DELETE' })
      if (!res.ok) throw new Error('reset')
    } catch {
      setNotice('Could not start a new chat. Please try again.')
      setConfirmReset(false)
      return
    }
    gen.current++
    pollGen.current++
    claimed.current.clear()
    store(THREAD_FLAG, null)
    store(SEEN_KEY, null)
    setMessages([])
    setPending([])
    setText('')
    setNotice(null)
    setWhatsapp(null)
    setLinked(false)
    knownLinked.current = null
    setDetails(null)
    setNeedsDetails(true)
    setConfirmReset(false)
    lastSend.current = -Infinity
    requestAnimationFrame(() => detailsRef.current?.focus())
  }

  /** The details step: opens the chat on the website, and maybe offers WhatsApp. The message to show, or null. */
  async function submitDetails(form: ChatDetails): Promise<string | null> {
    const g = gen.current
    const limit = timeoutSignal(TIMEOUT_MS)
    try {
      const res = await fetch('/api/chat/details', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, phone: form.phone, address: form.address }),
        signal: limit.signal,
      })
      const d = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; whatsapp?: { code: string; url: string } | null }
      if (g !== gen.current) return null
      if (res.ok && d.ok) {
        // A poll already on its way may still say the form is needed: it is dropped.
        gen.current++
        pollGen.current++
        setNeedsDetails(false)
        setWhatsapp(d.whatsapp ?? null)
        setNotice(null)
        store(THREAD_FLAG, '1')
        requestAnimationFrame(() => inputRef.current?.focus())
        return null
      }
      if (res.status === 503) { setEnabled(false); return null }
      if (res.status === 429) return TOO_FAST
      return d.error ?? 'Could not start the chat. Please try again.'
    } catch {
      return 'Could not start the chat. Please try again.'
    } finally {
      limit.clear()
    }
  }

  if (!show || !config) return null

  const bottom = floatBottom(market, isMd, stickyBarVisible, false)
  const chips = newestQuickReplies(messages, pending.length)
  const orderSummary = newestOrderSummary(messages, pending.length)
  const canReset = loaded && !signedIn && !needsDetails && (messages.length > 0 || pending.length > 0 || linked)
  // Closing forgets the thread on screen; the next open loads it afresh. So nothing of it is kept
  // in the page for whoever uses this browser next, signed in or out.
  const close = () => {
    pollGen.current++
    setConfirmReset(false)
    setOpen(false)
    setLoaded(false)
    setMessages([])
  }
  // Opening loads the whole thread once; after that each poll asks only for what is newer.
  const openPanel = () => {
    setOpen(true)
    setUnread(false)
    if (!loaded) void poll(true)
  }

  return (
    <>
      <button
        ref={fabRef}
        type="button"
        className="bp-chat-fab"
        style={{ bottom }}
        aria-label={open ? 'Close chat' : unread ? `Chat with ${config.name}, new reply` : `Chat with ${config.name}`}
        aria-expanded={open}
        aria-controls="bp-chat-panel"
        onClick={() => (open ? close() : openPanel())}
        onKeyDown={(e) => { if (e.key === 'Escape' && open) close() }}
      >
        {open ? <X size={26} aria-hidden="true" /> : <MessageCircle size={26} aria-hidden="true" />}
        {unread && !open && <span className="bp-chat-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div
          id="bp-chat-panel"
          className="bp-chat-panel"
          role="dialog"
          aria-modal={narrow ? true : undefined}
          aria-labelledby="bp-chat-title"
          style={{ '--bp-chat-bottom': `calc(${bottom} + 4.25rem)` } as React.CSSProperties}
          onKeyDown={(e) => {
            // The phone sheet covers the page, so Tab goes round inside it.
            if (e.key === 'Tab' && narrow) {
              const items = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)]
              const first = items[0]
              const last = items[items.length - 1]
              if (first && e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
              else if (last && !e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
              return
            }
            if (e.key !== 'Escape') return
            e.stopPropagation()
            if (confirmReset) setConfirmReset(false)
            else close()
          }}
        >
          <div className="bp-chat-head">
            <h2 id="bp-chat-title" className="bp-chat-title">{config.name}</h2>
            <button type="button" className="bp-chat-icon-btn" aria-label="Close chat" onClick={close}>
              <X size={22} aria-hidden="true" />
            </button>
          </div>

          {enabled && linked && (
            <p className="bp-chat-banner" role="status">Linked to your WhatsApp. Replies go there and show here too.</p>
          )}

          <div ref={logRef} className="bp-chat-log" role="log" aria-live="polite" aria-label="Messages">
            <ChatThread
              messages={messages}
              pending={pending}
              greeting={loaded && config.greeting ? config.greeting : null}
              onRetry={(p) => void send(p.text, p)}
              onCardTap={() => { if (narrow) close() }}
              typing={botTyping}
            />
          </div>

          {enabled && orderSummary && (
            <div className="bp-chat-chips" role="group" aria-label="Your order">
              <button type="button" className="bp-chat-chip is-primary" onClick={() => void send(CONFIRM_ORDER_TEXT)}>Confirm order</button>
              <button type="button" className="bp-chat-chip" onClick={() => void send(CHANGE_ORDER_TEXT)}>Change</button>
            </div>
          )}

          {enabled && chips && !orderSummary && (
            <div className="bp-chat-chips" role="group" aria-label="Suggested replies">
              {chips.replies.map((r) => (
                <button key={r} type="button" className="bp-chat-chip" onClick={() => void send(r)}>{r}</button>
              ))}
            </div>
          )}

          {enabled && notice && <p className="bp-chat-notice" role="alert">{notice}</p>}

          {enabled && canReset && (
            <div className="bp-chat-reset">
              {confirmReset ? (
                <>
                  <span>This clears the chat from this browser.</span>
                  <button type="button" className="bp-chat-link" onClick={() => void startNewChat()}>Clear chat</button>
                  <button type="button" className="bp-chat-link" onClick={() => setConfirmReset(false)}>Cancel</button>
                </>
              ) : (
                <button type="button" className="bp-chat-link" onClick={() => setConfirmReset(true)}>Start a new chat</button>
              )}
            </div>
          )}

          {enabled && !needsDetails && whatsapp && !linked && <ChatWhatsAppOffer url={whatsapp.url} />}

          {enabled && needsDetails ? (
            <ChatDetailsForm initial={details} onSubmit={submitDetails} firstRef={detailsRef} />
          ) : enabled ? (
            <ChatComposer
              text={text}
              setText={setText}
              onSend={() => void send(text, undefined, true)}
              inputRef={inputRef}
            />
          ) : (
            <p className="bp-chat-closed" role="status">
              {/* The floating WhatsApp button is hidden while the bubble shows, so the way to WhatsApp is here. */}
              {config.whatsapp ? (
                <>Chat is closed right now. You can still reach us on{' '}
                  <a href={`https://wa.me/${config.whatsapp}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>.</>
              ) : 'Chat is closed right now.'}
            </p>
          )}
        </div>
      )}
    </>
  )
}
