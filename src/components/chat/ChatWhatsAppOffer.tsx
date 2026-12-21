'use client'

// The offer to carry the chat on in WhatsApp. The link opens WhatsApp with "Verify BP-XXXXXX" typed
// in, to the bot's own number. Only an offer: chatting here goes on either way, and it goes once linked.
export default function ChatWhatsAppOffer({ url }: { url: string }) {
  return (
    <div className="bp-chat-offer">
      <p className="bp-chat-offer-text">Chat with us on WhatsApp instead?</p>
      <a className="bp-chat-offer-btn" href={url} target="_blank" rel="noopener">Continue on WhatsApp</a>
      <p className="bp-chat-offer-note">Or just keep typing here.</p>
    </div>
  )
}
