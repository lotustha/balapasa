# WhatsApp helper (tools/wa-notifier): how it runs on the server

The helper keeps one linked WhatsApp session open for the shop. It sends staff alerts, answers the
staff commands, passes customer messages to the site (which keeps them only when WhatsApp chat or order
updates are on) and sends the site's replies and order status messages from the linked number. It listens on
127.0.0.1 only; the site reaches it with `WA_NOTIFY_URL` and `WA_NOTIFY_TOKEN` from the site's own
`.env.local`.

## pm2

- Name: `balapasa-wa`
- Script: `/www/wwwroot/balapasa/tools/wa-notifier/server.mjs`
- Working folder: `/www/wwwroot/balapasa/tools/wa-notifier`

First start (once, by hand, with the environment below set):

```
cd /www/wwwroot/balapasa/tools/wa-notifier
npm ci --omit=dev
pm2 start server.mjs --name balapasa-wa --cwd /www/wwwroot/balapasa/tools/wa-notifier
pm2 save
```

After that the deploy looks after it: when a push changes anything under `tools/wa-notifier`, it
runs `npm ci --omit=dev` there if `package-lock.json` changed, then
`pm2 restart balapasa-wa --update-env` after the site restart. A server where `balapasa-wa` is not
in pm2 is skipped, and a failed install only leaves a warning; neither fails the deploy.

## Environment (names only; never commit the values)

Helper:

- `WA_NOTIFY_TOKEN`: required. Every request to the helper must carry it. The same value goes in the
  site's `.env.local`.
- `WA_DATA_DIR`: session and settings folder. Default `/root/.balapasa-wa`.
- `WA_PORT`: port on 127.0.0.1. Default `3099`.
- `WA_SITE_URL`: the site, for staff commands and forwarded customer messages. Default
  `http://127.0.0.1:3002` (the app's own port, not the public site).
- `WA_APP_DIR` (optional): where the sync scripts live. Default `/www/wwwroot/balapasa`.

Site (`.env.local`): `WA_NOTIFY_URL` (for example `http://127.0.0.1:3099`) and `WA_NOTIFY_TOKEN`.

## Session and re-linking

The linked session lives in `/root/.balapasa-wa` (`auth/` holds the WhatsApp keys, `config.json`
the commanding numbers). Keep it private (mode 700); anyone with a copy can send as the shop.

If the phone unlinks the device, or WhatsApp logs the session out, the helper clears the session and
waits. Re-link from Admin -> WhatsApp bot (shop owner only): scan the QR code or enter the pairing
code on the phone. Admin -> Chat bot shows whether the linked number is connected.

## Crontab

Cron does not load the site's environment, so put the real secret in place of `$CRON_SECRET` /
`<CRON_SECRET>` (the same `CRON_SECRET` as the other crons). Both call the app's own port every
minute.

Chat bot (answers chats left waiting, hands idle chats back to the bot):

```
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://localhost:3002/api/cron/chat-bot >> /var/log/balapasa-chat-bot.log 2>&1
```

Order updates on WhatsApp (does nothing while the switch is off):

```
* * * * * curl -fsS -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3002/api/cron/wa-order-updates >> /var/log/balapasa-wa-order-updates.log 2>&1
```

More detail on both in `src/lib/billing-cron.md`.

The same call sends the PDF invoice of confirmed orders when "Invoice on WhatsApp" is on in Admin ->
Chat bot (`WA_INVOICES`, off by default). `orders.wa_invoice_at` marks an order whose invoice was sent
or passed over; it is set before the send, so no invoice goes out twice. An order marked but not
sent (the log says `[wa-invoices] not sent ... keep`) is not tried again.

## Caps and pacing

- Messages to customers: at most 30 per customer number and 120 in total per hour. Over the cap
  the helper answers HTTP 429 and the site tries again later.
- Staff commands and staff alerts are not counted.
- Before each customer message the helper shows typing for up to 8 seconds (longer messages type
  longer).
- A customer who replies STOP gets no more automatic messages (no bot replies, no order updates)
  until they reply START.

## Owner notes

- Replies typed on the phone are not seen by the assistant. Take the chat over in Messaging first.
- A STOP sent while both switches (Answer on WhatsApp and Order updates on WhatsApp) are off is not
  recorded: the site keeps nothing then. The customer can send STOP again once either switch is on.
- Turning order updates off and on again starts them from that moment: only orders placed after it
  are messaged. Orders placed while the switch was off get nothing, and so do orders from before
  that are still in progress.
- The site must run as a single pm2 process in fork mode, because the order-update sweep guards
  against overlapping runs inside the process. Check with `pm2 describe balapasa`: exec mode `fork`,
  instances `1`. Cluster mode or more than one instance could message a customer twice.
- After a deploy that changes the helper, `balapasa-wa` must restart (the deploy does it). A helper
  still running older code refuses customer sends; the site then logs "WhatsApp helper is out of
  date: restart balapasa-wa" and sends nothing until it is restarted
  (`pm2 restart balapasa-wa --update-env`).
- Meta's WhatsApp webhook (the Cloud API number, not the linked number) moves a chat back to Meta
  only when the post carries a valid `X-Hub-Signature-256`. Set `WHATSAPP_APP_SECRET` (the Meta app
  secret, in the site's `.env.local` or app settings) for that; without it, messages are still
  received as before but a chat answered from the linked number stays on the linked number.
