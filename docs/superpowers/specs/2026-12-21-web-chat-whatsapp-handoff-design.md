# Website chat: one button, details first, WhatsApp hand-off

Date: 2026-12-21. Owner: Kamal Shrestha. Status: waiting for owner approval.

## Intent

The owner wants a single, simple way for a shopper to talk to the shop. While the AI chat is on, only one
chat button should show. Every chat starts with who the customer is and where they are. A customer who
uses WhatsApp should carry on there, because people in Nepal live in WhatsApp. They should still see the
whole conversation in the website's chat window.

## What the owner asked for

1. While AI chat is on (`CHATBOT_WEB`), the floating green WhatsApp button is hidden. Only the chat
   button shows.
2. Before the first message, the customer gives their **name, mobile number and address**.
3. If the number is on WhatsApp, the AI conversation continues on WhatsApp. If not, it stays on the website.
4. The website chat window shows the conversation too, including what was said on WhatsApp.

## Decisions taken in the conversation

- **The number is proven on WhatsApp (owner picked "A", then refined it: the customer writes first).**
  Without proof, anyone could type someone else's number and read that person's WhatsApp chat (their
  orders and address) on the website.
  - **The website shows a short code and a "Continue on WhatsApp" button.** The button is a `wa.me` link
    to the shop's linked number, with the message pre-filled, e.g. `Verify BP-4829`.
  - **The customer sends that message from WhatsApp.** When the helper receives it, the sender's number
    must match the number on the form, and the code must match a waiting website chat. Then the website
    chat is linked to that WhatsApp thread.
  - **Why the customer writes first (owner's request):**
    - It proves they own the WhatsApp account.
    - It opens the encryption session from their side before the bot sends anything. That avoids
      today's "Waiting for this message" failure.
    - WhatsApp is less likely to flag a business that replies than one that messages strangers first.
  - **No code is typed back on the website.** The website notices the link on its next poll.
  - **Codes expire after 15 minutes.** Each code is good for one use and tied to one website chat.
  - **The sender's number comes from WhatsApp itself.** A message may arrive under a privacy id with no
    phone number. Then the helper uses the number WhatsApp sends alongside it (`senderPn` /
    `remoteJidAlt`) or Baileys 7's privacy-id map. If no number can be found, the chat stays on the
    website, and the bot replies on WhatsApp: "Please continue on the website."
  - **The existing outgoing-code flow (`/api/mobile/phone/code`) is not used here.**
- **One shared conversation (approach 1).** Once the code checks out, the website chat window shows the
  customer's WhatsApp conversation (the `WHATSAPP` row in `conversations`, keyed by phone digits as
  `wa-incoming.ts` does).
  - Messages typed on the website and messages sent on WhatsApp land in that one thread.
  - The AI answers on WhatsApp, and the answer also shows on the website.
  - Admin sees one thread per customer.
- **WhatsApp must never block chatting (three safety nets).** The owner raised this after today's
  "Waiting for this message" outage, when the bot's messages could not be read.
  1. **Chat opens on the website as soon as the form is filled.** The code decides only whether the chat
     also moves to WhatsApp. It never decides whether they can chat.
  2. **"Continue on WhatsApp" is an offer, never a gate.** The customer can ignore it and keep chatting
     on the website, in a website-only thread with no WhatsApp history.
  3. **When the WhatsApp helper is not connected, or `CHATBOT_WA` is off, the offer is not shown.** The
     chat stays on the website. The bot's later replies on WhatsApp could still fail to decrypt, and the
     server cannot see that, so replies always show on the website too.

- **A linked browser shows the whole chat history (owner picked "A").** The link lasts 30 days after the
  last message in the thread, then that browser goes back to the details form.
  - "Start a new chat" ends the link for that browser at once.
  - The risk on a shared computer is accepted. The Verify message proves the number is theirs.

## Calls made by Claude (owner may correct)

- **Address is one text box ("Area, city").** The site resolves it to a city the way checkout does
  (`/api/shipping/city`), without the map, so the AI can quote delivery. It is stored on the thread,
  so the AI and staff can see it.
- **Signed-in customers get the form pre-filled** from their profile and default saved address.
  - The form is skipped when everything is present.
  - Linking to WhatsApp still needs the customer's own WhatsApp message, so the bot's first send is
    always a reply.
- **Hiding the WhatsApp button covers only the floating button.** The product page's "Order on WhatsApp"
  and the contact page links stay. If the chat bubble is not shown on a page (checkout, store closed),
  the WhatsApp button shows there as before.
- **The code box sits inside the chat window** under the first messages. It is not a separate page.
- **The AI is told the customer's name, phone and address** at the start of the thread, so it does not
  ask again.
- **Sending "Verify BP-xxxx" counts as START.** A customer who once sent STOP and now messages to link has
  asked to talk, so the opt-out is cleared, as `waIncomingAction` does for START.
  - A `HUMAN` thread stays with staff. The link still happens, and staff see it, but the bot sends no
    confirmation.
  - A `CLOSED` thread is reopened.
- **The WhatsApp offer shows only when the bot answers WhatsApp chats** (`waChatInMode === 'bot'`). In the
  "inbox" or "off" modes it is hidden.
- **Signed-in customers:** linking points their `APP` thread at the WhatsApp thread, the same way a guest's
  cookie is pointed.
  - Their earlier `APP` messages stay where they are, so staff keep that history.
  - From the link on, the website (and the app, which reads the same thread) shows and writes the
    WhatsApp thread.
  - The app is unreleased, so no live users are affected.
- **The form's details are untrusted text.**
  - Name is capped at 60 characters and address at 200, then stored on the website thread.
  - The phone goes into `customerPhone` on the website thread only, as today. It reaches the WhatsApp
    thread only after the link.
- **Several browsers may link to the same WhatsApp thread** (phone and laptop). Each link needs its own
  Verify message.

## How it should work

```
[Chat button] -> panel
  Step 1  Name ______  Mobile 98________  Address (area, city) ______   [Start chat]
          (site checks the city; chat opens on the website right away)
  Step 2  (only if the number is on WhatsApp and the bot is up)
          "Chat with us on WhatsApp instead?"   [Continue on WhatsApp]  (opens WhatsApp:
          "Verify BP-4829" to the shop number)          or just keep typing here
  After the helper receives the matching message: banner "Linked to your WhatsApp -
          replies go there and show here too." The window now shows the shared WhatsApp thread.
```

- **On a computer, `wa.me` opens WhatsApp Web or Desktop.** The pre-filled text works there too. A QR of
  the same link is a builder's option.

- **Before the link,** messages go to a website thread. On link, those messages move into the shared
  WhatsApp thread, so nothing the customer typed is lost. The bot answers there.
- **The "Verify BP-xxxx" message is not treated as a question.** The bot answers it with a short
  confirmation, e.g. "Linked. How can we help?", or with an answer to the last website question still
  waiting.
- **After the link,** the website session (cookie for guests, account for signed-in users)
  points at the shared thread. A message typed on the website is stored in it, and the bot's reply goes
  to WhatsApp and shows on the website.
- **If a WhatsApp send fails later,** for example because the helper disconnected, the reply is still
  stored and shows on the website. The website keeps working.
- **"Start a new chat"** on the website forgets the link for this browser only. Nothing is deleted.

## Goals

- One chat button while AI chat is on.
- Every chat starts with name, number and address.
- WhatsApp users continue on WhatsApp, with the same conversation visible on the website.
- Nobody can read another person's WhatsApp chat by typing their number.
- Chat on the website works whenever WhatsApp does not.

## Non-goals

- No change to the mobile app's chat screen. The app thread is shared with the website for signed-in
  users today. If a signed-in user's site chat becomes the WhatsApp thread, the app shows it the same way
  the website does. A new app release is not part of this work.
- No sign-up or login is created by the chat form.
- No change to how staff take over or how the AI decides answers, beyond giving it the customer details.

## Anti-goals (a failure even if it "works")

- A customer is stuck unable to chat because a code did not arrive.
- One person's WhatsApp messages show in another person's browser.
- The same question answered twice because two threads exist for one person.

## Constraints

- **Rate limits:** the number check ("is this number on WhatsApp") uses the helper's existing cap of 60
  an hour. The website chat's existing per-IP limits also apply.
- **Privacy ids:** the WhatsApp thread key must match what `wa-incoming.ts` produces when that customer
  later writes from WhatsApp (phone digits, or `lid:` with `moveLidThread`). Otherwise two threads appear.
- **Bot rules:** the bot only answers a `WHATSAPP` thread with `waJid` set (`rules.ts`). A thread made
  from the website must get `waJid` (the phone's `@s.whatsapp.net` address, which Baileys 7 maps to the
  privacy id).
- **Order updates:** STOP / opt-out on WhatsApp must keep working for these threads.

## Left to the builder

- **How the website session points at the shared thread:** a new column on `conversations`, or a small
  link table.
- How to move pre-verification messages into the shared thread.
- The exact copy and look, matching the existing `bp-chat-*` styles.
- Admin inbox labels showing that a WhatsApp thread started on the website.
