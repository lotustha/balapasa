# Home spotlight banner — deployment note

Branch `home-spotlight`. Spec: `docs/superpowers/specs/2026-12-10-home-spotlight-banner-design.md`.

## What changes on deploy

- **Marketplace layout only.** The welcome card ("Where Tech Meets Beauty", sub-heading, two
  buttons) is replaced by a rotating banner of up to 4 slides as soon as the store has a featured
  product or a product on a live sale. Classic theme and shop pages are unchanged.
- Phone: the banner sits under the category row in place of the headline strip; it swipes and
  never moves on its own.
- The Featured shops tiles move out of the welcome card into the Featured shops shelf (shown at
  every width when the banner is on).
- The hero headline stays the page's only `h1`, hidden on screen (search engines still read it).

## Setup

- **No database migration.** New setting key `HOME_SPOTLIGHT_JSON` in `app_settings`; when it is
  missing the default is automatic slides on, no picture slides.
- Nothing to run on the server beyond the normal build and restart.

## For the owner

- Admin → Settings → **Home banner**: automatic product slides on/off, up to 3 picture slides
  (picture, link, alt text), and "Showing now" with what the home page shows.
- To steer it: tick products as featured, or put them on sale.
- **To turn it off:** switch automatic slides off and have no picture slides on. The home page then
  shows the old welcome card with the Homepage hero text.

## Not verified before merge

- The Home banner tab was not clicked through signed in (no local admin login was available).
- A sale ending while the page is open, reduced motion, and the deal-of-the-day exclusion were
  checked by unit tests only (the local data had no live deal of the day).
