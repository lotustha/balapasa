'use client'

import type { RefObject } from 'react'
import { SendHorizontal } from 'lucide-react'
import { CHAT_MAX_CHARS } from '@/lib/app-chat'

function countAnnouncement(left: number): string {
  if (left <= 0) return 'No characters left'
  if (left <= 50) return '50 or fewer characters left'
  if (left <= 100) return '100 or fewer characters left'
  return ''
}

/** The phone field (a signed-out visitor's first message only) and the message box. Enter sends; Shift+Enter is a new line. */
export default function ChatComposer({ text, setText, phone, setPhone, askPhone, phoneError, onSend, inputRef, phoneRef }: {
  text: string
  setText: (v: string) => void
  phone: string
  setPhone: (v: string) => void
  askPhone: boolean
  phoneError: string | null
  onSend: () => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  phoneRef: RefObject<HTMLInputElement | null>
}) {
  const left = CHAT_MAX_CHARS - text.length
  return (
    <form className="bp-chat-compose" onSubmit={(e) => { e.preventDefault(); onSend() }}>
      {askPhone && (
        <>
          <label htmlFor="bp-chat-phone" className="bp-chat-label">Your mobile number, so we can reach you about your order</label>
          <input
            ref={phoneRef}
            id="bp-chat-phone"
            className="bp-chat-field"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="98XXXXXXXX"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            aria-invalid={phoneError ? true : undefined}
            aria-describedby={phoneError ? 'bp-chat-phone-error' : undefined}
          />
          {phoneError && <p id="bp-chat-phone-error" className="bp-chat-error" role="alert">{phoneError}</p>}
        </>
      )}
      <div className="bp-chat-row-input">
        <label htmlFor="bp-chat-input" className="bp-sr-only">Message</label>
        <textarea
          ref={inputRef}
          id="bp-chat-input"
          className="bp-chat-field"
          rows={1}
          maxLength={CHAT_MAX_CHARS}
          placeholder="Write a message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Not while an input method is composing (Devanagari keyboards confirm with Enter).
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              onSend()
            }
          }}
        />
        <button type="submit" className="bp-chat-send" aria-label="Send message" disabled={!text.trim()}>
          <SendHorizontal size={20} aria-hidden="true" />
        </button>
      </div>
      {left <= 200 && <p className="bp-chat-count" aria-hidden="true">{left} characters left</p>}
      {/* Read out only at a few steps, not on every key. */}
      <p className="bp-sr-only" aria-live="polite">{countAnnouncement(left)}</p>
    </form>
  )
}
