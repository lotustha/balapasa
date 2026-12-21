'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Send, Loader2,
  ArchiveX, ArchiveRestore, Phone, CheckCheck, Check, Bot, UserRound, ImageOff,
} from 'lucide-react'
import { chatMeta } from '@/lib/app-chat'
import { formatPrice } from '@/lib/utils'
import { allowedHref, cardImage } from '@/components/chat/chat-view'
import { senderLabel, botBar, conversationTitle } from '@/lib/chat-bot/admin-view'

interface Message {
  id: string; direction: string; content: string; status: string; createdAt: string
  mediaUrl?: string | null; mediaType?: string | null
  sender?: string | null; meta?: unknown
}
interface Conversation {
  id: string; platform: string; customerId: string
  customerName: string | null; customerPhone: string | null; status: string
  botState?: string; botOn?: boolean
  // Set on a website or app chat linked to the customer's WhatsApp thread.
  linkedToId?: string | null
  messages: Message[]
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-NP', { hour: '2-digit', minute: '2-digit' })
}
function formatDay(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return 'Today'
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-NP', { weekday: 'long', day: 'numeric', month: 'short' })
}

function CardThumb({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="w-11 h-11 rounded-lg bg-slate-100 overflow-hidden shrink-0 flex items-center justify-center text-slate-300">
      {src && !failed
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt="" className="w-full h-full object-cover" onError={() => setFailed(true)} />
        : <ImageOff size={16} aria-hidden="true" />}
    </span>
  )
}

/** Product cards and quick replies the bot sent, shown as the customer saw them; nothing here sends anything. */
function MetaView({ raw }: { raw: unknown }) {
  const meta = chatMeta(raw)
  if (!meta) return null
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  return (
    <div className="mt-1.5 space-y-1.5 w-full max-w-xs">
      {meta.products?.map((p, i) => {
        const href = origin ? allowedHref(p.url, origin) : null
        const img = cardImage(p.image)
        const body = (
          <>
            <CardThumb src={img} />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-slate-800 truncate">{p.name}</span>
              <span className="block text-[11px] text-slate-500">{formatPrice(p.price)}</span>
            </span>
          </>
        )
        const cls = 'flex items-center gap-2.5 p-2 bg-white border border-slate-200 rounded-xl'
        const key = `${i}-${p.slug}`
        return href
          ? <a key={key} href={href} target="_blank" rel="noopener noreferrer" className={`${cls} hover:border-primary/40 transition-colors`}>{body}</a>
          : <div key={key} className={cls}>{body}</div>
      })}
      {meta.quickReplies && (
        <div className="flex flex-wrap justify-end gap-1.5" aria-label="Quick replies the customer was offered">
          {meta.quickReplies.map((q, i) => (
            <span key={`${i}-${q}`} className="px-2.5 py-1 bg-white border border-slate-200 text-slate-600 text-[11px] font-semibold rounded-full">{q}</span>
          ))}
        </div>
      )}
    </div>
  )
}

function Bubble({ msg }: { msg: Message }) {
  const isOut = msg.direction === 'OUT'
  const label = senderLabel(msg.direction, msg.sender)
  const isBot = msg.sender === 'BOT'
  return (
    <div className={`flex flex-col ${isOut ? 'items-end' : 'items-start'}`}>
      {label && (
        <span className="flex items-center gap-1 text-[10px] font-bold text-slate-500 mb-0.5 mr-1">
          {isBot ? <Bot size={10} aria-hidden="true" /> : <UserRound size={10} aria-hidden="true" />} {label}
        </span>
      )}
      <div className={`max-w-[72%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed shadow-sm ${
        isOut && isBot
          ? 'bg-sky-600 text-white rounded-br-sm shadow-sky-600/20'
          : isOut
          ? 'bg-primary text-white rounded-br-sm shadow-primary/20'
          : 'bg-white border border-slate-100 text-slate-800 rounded-bl-sm'
      }`}>
        {msg.mediaUrl && (
          msg.mediaType === 'video' ? (
            <video src={msg.mediaUrl} controls className="mb-1.5 rounded-xl max-w-full max-h-72" />
          ) : (
            <a href={msg.mediaUrl} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={msg.mediaUrl} alt="" className="mb-1.5 rounded-xl max-w-full max-h-72 object-cover" />
            </a>
          )
        )}
        {msg.content && <p>{msg.content}</p>}
        <div className={`flex items-center gap-1 mt-1 ${isOut ? 'justify-end' : ''}`}>
          <span className={`text-[10px] ${isOut ? 'text-white/60' : 'text-slate-400'}`}>
            {formatTime(msg.createdAt)}
          </span>
          {isOut && (
            msg.status === 'SENT'
              ? <Check size={11} className="text-white/60" />
              : msg.status === 'DELIVERED' || msg.status === 'READ'
              ? <CheckCheck size={11} className={msg.status === 'READ' ? 'text-blue-200' : 'text-white/60'} />
              : <span className="text-[9px] text-red-300">Failed</span>
          )}
        </div>
      </div>
      {isOut && msg.meta != null && <MetaView raw={msg.meta} />}
    </div>
  )
}

function DateSeparator({ date }: { date: string }) {
  return (
    <div className="flex items-center gap-3 my-4">
      <div className="flex-1 h-px bg-slate-200/60" />
      <span className="text-[10px] font-bold text-slate-400 px-3 py-1 bg-white rounded-full border border-slate-200/80">
        {date}
      </span>
      <div className="flex-1 h-px bg-slate-200/60" />
    </div>
  )
}

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>()
  const router  = useRouter()
  const [conv,    setConv]    = useState<Conversation | null>(null)
  const [reply,   setReply]   = useState('')
  const [sending, setSending] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [barError, setBarError] = useState<string | null>(null)
  // A reply the server refused: the text stays in the box. `linkedToId`: the chat continues on WhatsApp there.
  const [sendError, setSendError] = useState<{ text: string; linkedToId: string | null } | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef  = useRef<HTMLTextAreaElement>(null)

  // Bumped when a take-over or give-back starts and again when it ends: a poll that began before then
  // may carry the old state, so its botState is not taken.
  const switchGen = useRef(0)

  const load = useCallback(async () => {
    const gen = switchGen.current
    const res = await fetch(`/api/admin/messaging/${id}`)
    if (!res.ok) return
    const next = (await res.json()).conversation as Conversation
    setConv(prev => gen === switchGen.current || !prev ? next : { ...next, botState: prev.botState })
  }, [id])

  // The first load runs from a timer, like the polls after it.
  useEffect(() => {
    const first = setTimeout(load, 0)
    const t = setInterval(load, 4000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [load])
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [conv?.messages.length])

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (!reply.trim() || sending) return
    setSending(true)
    setSendError(null)
    const res = await fetch(`/api/admin/messaging/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: reply }),
    }).catch(() => null)
    if (!res?.ok) {
      const d = await res?.json().catch(() => ({})) as { linkedToId?: unknown } | undefined
      const linkedToId = res?.status === 409 && typeof d?.linkedToId === 'string' ? d.linkedToId : null
      setSendError(linkedToId
        ? { text: 'This chat continues on WhatsApp. Reply there.', linkedToId }
        : { text: 'Could not send the reply. Check the connection and try again.', linkedToId: null })
      setSending(false)
      return
    }
    setReply('')
    await load()
    setSending(false)
    inputRef.current?.focus()
  }

  async function toggleStatus() {
    if (!conv) return
    const newStatus = conv.status === 'OPEN' ? 'CLOSED' : 'OPEN'
    await fetch(`/api/admin/messaging/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus }),
    })
    setConv(c => c ? { ...c, status: newStatus } : null)
  }

  async function switchBot(next: 'BOT' | 'HUMAN') {
    if (switching) return
    setSwitching(true); setBarError(null)
    switchGen.current++
    try {
      const res = await fetch(`/api/admin/messaging/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botState: next }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error('refused')
      // The reply carries the conversation without its messages: only the state is taken from it.
      const botState = typeof d.conversation?.botState === 'string' ? d.conversation.botState : next
      setConv(c => c ? { ...c, botState } : null)
    } catch {
      // The server's error text can be a raw database message: staff get plain words.
      setBarError(`${next === 'HUMAN' ? 'Could not take over' : 'Could not give the chat back'}. Check the connection and try again.`)
    } finally {
      switchGen.current++
      setSwitching(false)
    }
  }

  if (!conv) return (
    <div className="flex items-center justify-center h-64">
      <Loader2 size={24} className="animate-spin text-primary" />
    </div>
  )

  // Group messages by date
  const grouped: { date: string; messages: Message[] }[] = []
  for (const msg of conv.messages) {
    const day = formatDay(msg.createdAt)
    const last = grouped[grouped.length - 1]
    if (last?.date === day) last.messages.push(msg)
    else grouped.push({ date: day, messages: [msg] })
  }

  const isWA = conv.platform === 'WHATSAPP'
  const isApp = conv.platform === 'APP'
  const isWeb = conv.platform === 'WEB'
  const platformName = isWA ? 'WhatsApp' : isApp ? 'the app' : isWeb ? 'the website chat' : 'Messenger'
  const title = conversationTitle(conv)
  const bar = botBar(conv.platform, conv.botState, conv.botOn === true)
  const barTone = !bar?.next ? 'slate' : conv.botState === 'HUMAN' ? 'amber' : 'sky'

  return (
    <div className="flex flex-col" style={{ height: 'calc(100vh - 64px)' }}>
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 md:px-6 py-4 border-b border-slate-100 bg-white shrink-0 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={() => router.back()}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer transition-all">
            <ArrowLeft size={16} />
          </button>
          <div className="relative">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-primary/20 to-primary/10 flex items-center justify-center">
              <span className="text-sm font-extrabold text-primary">
                {title[0]?.toUpperCase()}
              </span>
            </div>
            <div className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white ${isWA ? 'bg-green-500' : isApp ? 'bg-violet-500' : isWeb ? 'bg-sky-500' : 'bg-blue-500'}`} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="font-bold text-slate-800 text-sm">{title}</p>
              <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${isWA ? 'bg-green-100 text-green-700' : isApp ? 'bg-violet-100 text-violet-700' : isWeb ? 'bg-sky-100 text-sky-700' : 'bg-blue-100 text-blue-700'}`}>
                {isWA ? 'WhatsApp' : isApp ? 'App' : isWeb ? 'Website' : 'Messenger'}
              </span>
              {conv.linkedToId && (
                <Link href={`/admin/messaging/${conv.linkedToId}`}
                  className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-green-100 text-green-700 hover:underline">
                  Linked to WhatsApp
                </Link>
              )}
            </div>
            <div className="flex items-center gap-2 mt-0.5 empty:hidden">
              {/* On narrow screens the status pill on the right is hidden; this short label stands in. */}
              <span className={`sm:hidden flex items-center gap-1 text-[11px] font-bold ${conv.status === 'OPEN' ? 'text-green-700' : 'text-slate-500'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${conv.status === 'OPEN' ? 'bg-green-500' : 'bg-slate-400'}`} />
                {conv.status === 'OPEN' ? 'Open' : 'Closed'}
              </span>
              {conv.customerPhone && conv.customerPhone !== title && (
                <p className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Phone size={9} /> {conv.customerPhone}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold ${conv.status === 'OPEN' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${conv.status === 'OPEN' ? 'bg-green-500' : 'bg-slate-400'}`} />
            {conv.status === 'OPEN' ? 'Open' : 'Closed'}
          </div>
          <button onClick={toggleStatus}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer transition-colors">
            {conv.status === 'OPEN'
              ? <><ArchiveX size={13} /> Close</>
              : <><ArchiveRestore size={13} /> Reopen</>}
          </button>
        </div>
      </div>

      {/* Who is answering: the bot or a person (app and website chats only) */}
      {bar && (
        <div className={`flex items-center justify-between gap-3 px-4 md:px-6 py-2.5 border-b shrink-0 ${barTone === 'amber' ? 'bg-amber-50 border-amber-100' : barTone === 'sky' ? 'bg-sky-50 border-sky-100' : 'bg-slate-50 border-slate-200'}`}>
          <div className="min-w-0">
            <p className={`flex items-center gap-1.5 text-sm font-bold ${barTone === 'amber' ? 'text-amber-800' : barTone === 'sky' ? 'text-sky-800' : 'text-slate-700'}`}>
              {barTone === 'sky' ? <Bot size={14} aria-hidden="true" /> : <UserRound size={14} aria-hidden="true" />} {bar.text}
            </p>
            {barError && <p role="alert" className="text-xs text-red-600 mt-0.5">{barError}</p>}
          </div>
          {bar.next && (
            <button onClick={() => bar.next && switchBot(bar.next)} disabled={switching}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer transition-colors shrink-0">
              {switching && <Loader2 size={12} className="animate-spin" />} {bar.action}
            </button>
          )}
        </div>
      )}

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-2"
        style={{ background: 'linear-gradient(160deg, #F0FDF4 0%, #EFF6FF 50%, #FAF5FF 100%)' }}>
        {conv.messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-slate-400">
            <div className="w-14 h-14 rounded-2xl bg-white border border-slate-100 flex items-center justify-center mb-3 shadow-sm">
              <Send size={20} className="text-slate-300" />
            </div>
            <p className="text-sm font-semibold">No messages yet</p>
            <p className="text-xs mt-1">Start the conversation below</p>
          </div>
        ) : (
          grouped.map(group => (
            <div key={group.date}>
              <DateSeparator date={group.date} />
              <div className="space-y-2">
                {group.messages.map(m => <Bubble key={m.id} msg={m} />)}
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Reply area */}
      {conv.status === 'OPEN' ? (
        <form onSubmit={send} className="px-5 py-4 border-t border-slate-100 bg-white shrink-0">
          <div className="flex items-end gap-3">
            <textarea
              ref={inputRef}
              value={reply}
              onChange={e => setReply(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e as unknown as React.FormEvent) } }}
              placeholder={`Reply via ${platformName}… (Enter to send, Shift+Enter for new line)`}
              rows={2}
              className="flex-1 px-4 py-3 text-sm border border-slate-200 rounded-2xl bg-slate-50 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all resize-none leading-relaxed"
            />
            <button type="submit" disabled={sending || !reply.trim()}
              className="w-11 h-11 rounded-2xl bg-primary hover:bg-primary-dark disabled:opacity-40 text-white flex items-center justify-center transition-all cursor-pointer shrink-0 shadow-md shadow-primary/20 active:scale-95">
              {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </div>
          {sendError && (
            <p role="alert" className="text-xs text-red-600 mt-2 ml-1">
              {sendError.text}
              {sendError.linkedToId && (
                <> <Link href={`/admin/messaging/${sendError.linkedToId}`} className="underline font-bold">Open the WhatsApp chat</Link></>
              )}
            </p>
          )}
          <p className="text-[10px] text-slate-400 mt-2 ml-1">
            {isWA ? 'WhatsApp allows replies within 24 hours of last customer message'
              : isApp ? 'The customer gets your reply as a notification on their phone'
              : isWeb ? 'The customer sees your reply in the chat on the website'
              : 'Messenger session active'}
          </p>
        </form>
      ) : (
        <div className="px-5 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between shrink-0">
          <p className="text-sm text-slate-400">Conversation is closed</p>
          <button onClick={toggleStatus}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-primary text-white text-xs font-bold rounded-xl cursor-pointer hover:bg-primary-dark transition-colors">
            <ArchiveRestore size={13} /> Reopen conversation
          </button>
        </div>
      )}
    </div>
  )
}
