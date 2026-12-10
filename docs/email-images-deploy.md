# Email images and courier name: deployment note

Branch `email-images-courier`. No database change: nothing to `db push`.

Do not push to `master` to try it: a push to `master` deploys the site. Merging and deploying are the owner's steps.

## What goes live

- Every picture in a mail is a full address (`https://<store>/uploads/...`), so product pictures and the logo load in every mail client.
- Mails name the partner the order is booked with (Pick & Drop, Pathao or Hello Service Nepal), not Pathao for all.
- Seller-order mails show the seller's logo on the "sold by" line.
- The default store description (used as the line under the logo in mails when no SEO description is saved) no longer says "via Pathao".

## The store logo in mails

Outlook on the desktop shows no WebP, and the store logo is uploaded as one. Saving the logo in admin → Settings now also writes a PNG copy next to it and mails use that copy.

For the logo already set, nothing breaks on deploy day: until a copy exists, mails show the WebP logo as before (fine in Gmail, Apple Mail and Outlook on the web and phones). To give Outlook on the desktop a logo too, right after the deploy, on the server, from the app folder:

```bash
node scripts/emails/email-logo.mjs --production          # dry run: prints the logo and where the copy goes
node scripts/emails/email-logo.mjs --production --apply  # writes the copy and stores STORE_LOGO_EMAIL_URL
```

Saving the logo again in admin → Settings does the same thing.

Not handled: a logo saved as a full address (`https://.../x.webp`), even one on this site. No copy is made for it, and mails show it as it is.

## Check after deploy

- admin → Settings → SEO: if the saved description still says "via Pathao", change it. It is printed under the logo in every mail.
- admin → Emails → preview order-confirmation, abandoned-cart and back-in-stock: pictures load from the store's own address.
- Send a test mail to a Gmail and an Outlook inbox.

## Not changed on purpose

A seller's typed courier name (a hand-entered shipment with "Other courier") is not shown to the customer. The mail and the package page say "the seller's courier". `carrier_name` is the seller's free text, and the schema keeps it from customers; only names from the admin's courier list reach them.
