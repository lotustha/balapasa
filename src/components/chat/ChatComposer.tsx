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

/** The message box (the details form, ChatDetailsForm, comes before it). Enter sends; Shift+Enter is a new line. */
export default function ChatComposer({ text, setText, onSend, inputRef }: {
  text: string
  setText: (v: string) => void
  onSend: () => void
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const left = CHAT_MAX_CHARS - text.length
  return (
    <form className="bp-chat-compose" onSubmit={(e) => { e.preventDefault(); onSend() }}>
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
