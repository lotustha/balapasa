'use client'

import { Component, useState, type ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ImageOff } from 'lucide-react'
import type { ChatMessage, MessageMeta } from '@/lib/app-chat'
import { formatPrice } from '@/lib/utils'
import { allowedHref, cardImage, nepalTime, withPending, type Pending } from './chat-view'

/** The messages, oldest first, with day chips; the greeting while the thread is empty. Text is always plain text. */
export default function ChatThread({ messages, pending, greeting, onRetry, onCardTap, typing = false }: {
  messages: ChatMessage[]
  pending: Pending[]
  greeting: string | null
  onRetry: (p: Pending) => void
  onCardTap: () => void
  /** The bot is writing a reply: three dots after the last message. */
  typing?: boolean
}) {
  // Each message on its way sits before the replies that came after it was sent.
  const items = withPending(messages, pending, new Date())
  return (
    <>
      {greeting && messages.length === 0 && pending.length === 0 && (
        <div className="bp-chat-row is-shop">
          <span className="bp-chat-who">Assistant</span>
          <p className="bp-chat-text">{greeting}</p>
        </div>
      )}
      {items.map((item) => item.kind === 'day'
        ? <p key={`day-${item.key}`} className="bp-chat-day">{item.label}</p>
        : item.kind === 'pending'
        ? <PendingRow key={item.pending.localId} p={item.pending} onRetry={onRetry} />
        : <MessageRow key={item.message.id} m={item.message} onCardTap={onCardTap} />)}
      {typing && (
        <div className="bp-chat-row is-shop">
          <span className="bp-chat-who">Assistant is typing</span>
          <p className="bp-chat-text bp-chat-typing" aria-label="Assistant is typing">
            <span /><span /><span />
          </p>
        </div>
      )}
    </>
  )
}

function PendingRow({ p, onRetry }: { p: Pending; onRetry: (p: Pending) => void }) {
  return (
    <div className="bp-chat-row is-me">
      <span className="bp-sr-only">You:</span>
      <p className="bp-chat-text">{p.text}</p>
      <span className="bp-chat-meta">
        {p.status === 'sending'
          ? 'Sending…'
          : <>
              <span className="bp-chat-failed">Not sent.</span>
              <button type="button" className="bp-chat-retry" onClick={() => onRetry(p)}>Retry</button>
            </>}
      </span>
    </div>
  )
}

function MessageRow({ m, onCardTap }: { m: ChatMessage; onCardTap: () => void }) {
  const me = m.sender === 'me'
  const photo = cardImage(m.mediaUrl)
  return (
    <div className={`bp-chat-row ${me ? 'is-me' : 'is-shop'}`}>
      {me
        ? <span className="bp-sr-only">You:</span>
        : <span className="bp-chat-who">{m.sender === 'bot' ? 'Assistant' : 'Bala Pasa team'}</span>}
      {photo && (
        <div className="bp-chat-photo">
          <PictureGuard fallback={<ImageOff size={24} aria-label="Photo" />}>
            <Image src={photo} alt="Photo" fill sizes="192px" className="object-cover" />
          </PictureGuard>
        </div>
      )}
      {m.text && <p className="bp-chat-text">{m.text}</p>}
      {m.meta?.products && <Cards products={m.meta.products} onCardTap={onCardTap} />}
      {m.meta?.order && <Link href={m.meta.order.url} prefetch={false} className="bp-chat-track" onClick={onCardTap}>Track order {m.meta.order.code}</Link>}
      <span className="bp-chat-meta"><time dateTime={m.createdAt}>{nepalTime(m.createdAt)}</time></span>
    </div>
  )
}

type Card = NonNullable<MessageMeta['products']>[number]

function Cards({ products, onCardTap }: { products: Card[]; onCardTap: () => void }) {
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  return (
    <ul className="bp-chat-cards">
      {products.map((p) => {
        const href = origin ? allowedHref(p.url, origin) : null
        const body = (
          <>
            <CardPicture src={cardImage(p.image)} />
            <span className="min-w-0 flex flex-col">
              <span className="bp-chat-card-name">{p.name}</span>
              <span className="bp-chat-card-price">{formatPrice(p.price)}</span>
            </span>
          </>
        )
        return (
          <li key={p.slug}>
            {href
              ? <Link href={href} prefetch={false} className="bp-chat-card" onClick={onCardTap}>{body}</Link>
              : <div className="bp-chat-card">{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}

/** The product's picture through next/image (the storefront's remote patterns apply); a failed or missing one is a neutral box. */
function CardPicture({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false)
  const placeholder = <ImageOff size={20} aria-hidden="true" />
  return (
    <span className="bp-chat-card-img">
      {src && !failed
        ? (
          <PictureGuard fallback={placeholder}>
            <Image src={src} alt="" fill sizes="56px" className="object-cover" onError={() => setFailed(true)} />
          </PictureGuard>
        )
        : placeholder}
    </span>
  )
}

/**
 * next/image throws while rendering (in development) for a host next.config.ts does not allow; a
 * picture like that becomes the placeholder instead of taking the page down.
 */
class PictureGuard extends Component<{ fallback: ReactNode; children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() {
    return { broken: true }
  }
  render() {
    return this.state.broken ? this.props.fallback : this.props.children
  }
}
