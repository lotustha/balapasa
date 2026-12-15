# Mobile-number sign-in and Google sign-in (customer app) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Customers of the Bala Pasa shopping app sign up and sign in with their mobile number and a password (email optional), the number confirmed with a code sent on WhatsApp when the number is on WhatsApp; they can also "Continue with Google".

**Architecture:** Server (Next.js 16, website repo `ecommerce`, branch `phone-login`) gains additive Prisma fields, a pure helper module, a WhatsApp "is this number on WhatsApp" helper route, and new `/api/mobile/...` routes. The Flutter app (`D:/nextjs/balapasa/balapasa_app-chat-bot`, branch `chat-bot`) gets mobile-first sign-in/sign-up screens, a code screen, a forgot-password flow, an "add your mobile" screen after Google sign-in, and a Google button shown only when the server says Google is set up.

**Tech Stack:** Next.js 16.2 App Router, Prisma 7 (Postgres), jose 6, bcryptjs, node:test `.test.mjs`; Flutter + GetX + dio; Baileys helper in `tools/wa-notifier/server.mjs`.

**Spec:** Owner decisions, 2026-12-15 (no separate spec file):
- "in balapasa user, add login with gmail as well, and mobile number is more important"
- Chosen: "Sign in with mobile": customers sign up and sign in with mobile number + password; email optional; one account per number; confirmed by a code on WhatsApp from the linked number.
- "if user has whatsapp in that mobile, confirm it via whatsapp code" → a number on WhatsApp must be confirmed by code; a number not on WhatsApp may sign up unconfirmed (`phoneVerifiedAt` stays null).
- Google: build now, hidden until the owner sets the key.

## Global Constraints

- Schema changes only ADD (new nullable columns, new tables). Deploy runs `prisma db push --accept-data-loss`; old app builds are installed. Never `prisma db push/migrate/pull` locally (shared DB): run `npx prisma generate` only.
- Existing routes keep their request and response shapes; new fields are additive. `/api/mobile/auth` with `{email, password}` must behave exactly as today.
- Read `node_modules/next/dist/docs/` before writing Next.js route code (AGENTS.md).
- Nepal mobile numbers: use `normaliseNepalMobile` from `src/lib/delivery/phone.ts` (returns 10 digits `9[78]XXXXXXXX` or null). Stored on `Profile.phone` as those 10 digits. WhatsApp jid: `977<10 digits>@s.whatsapp.net`.
- Phone-only accounts get a placeholder email `p<10 digits>@phone.invalid` (Profile.email is required and unique). `.invalid` never receives mail: `sendEmail` in `src/lib/email.ts` must skip any recipient ending `.invalid` (return `{ id: null, error: null }` without sending) and the app must never show the placeholder (show the phone instead).
- Codes: 6 digits, valid 10 minutes, at most 5 wrong tries per code, stored only as HMAC-SHA256(code, `JWT_SECRET` or `AUTH_SECRET` env, whichever `src/lib/auth.ts` uses) — never in plain text, never logged. A new code for the same phone+purpose replaces the old one.
- Rate limits (use `src/lib/rate-limit.ts` `blockedFor`/`recordAttempt`/`clientIp`/`tooManyAttempts`): sending codes 3 per phone per 15 min, 10 per IP per hour; verifying codes 10 wrong per IP per 15 min. Password login by phone uses the same limits as `passwordLogin` (key on the phone digits instead of email).
- WhatsApp message text (exact): `Your Bala Pasa code is 123456. It expires in 10 minutes. Do not share it with anyone.` (with the real code). Send with `waSendLinked(jid, text)` from `src/lib/wa-bot.ts`.
- Never send the code or a password back in any response. Error messages are plain English, short.
- Google: verify the ID token with jose `jwtVerify` against `createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))`, issuer `https://accounts.google.com` or `accounts.google.com`, audience = any of the comma-separated `GOOGLE_OAUTH_CLIENT_IDS` env; require `email_verified === true`. Google is "enabled" only when `GOOGLE_OAUTH_CLIENT_IDS` and `GOOGLE_OAUTH_SERVER_CLIENT_ID` are both set.
- Successful sign-in responses use the existing shape of `/api/mobile/auth`: `{ token, user: { id, email, name, role, phone } }` plus the auth cookie, built with `signToken` / `AUTH_COOKIE` / `cookieOptions`, plus new `user.phoneVerified: boolean`. For a placeholder email, `user.email` is `null`.
- Only CUSTOMER role accounts may be created by these routes. Phone sign-in must never sign into an ADMIN/STAFF account that has no password match (password always required for phone login).
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A number already used by another account: sign-up refuses ("This number already has an account. Sign in instead."); linking refuses the same way when another account has it *verified*. Unverified duplicates from old data must not block or hijack: phone+password login tries every account with that phone and signs into the one whose password matches.
2. Code replay / brute force: a used or expired code fails; the 6th wrong try kills the code; codes for `signup` cannot be used for `reset` or `link`.
3. WhatsApp helper down or number not on WhatsApp: `code` answers `{ sent: false, onWhatsApp: false }` for a number not on WhatsApp (sign-up then proceeds without a code), and a 503 "Could not send the code on WhatsApp right now. Try again in a minute." when the helper is down. Reset requires a code, so a number not on WhatsApp cannot reset by phone (message: "This number is not on WhatsApp. Sign in with email, or contact us.").
4. Google account whose email already has a password account: sign in to that same account (email matched case-insensitively), never a second account.
5. Old app builds keep working: `/api/mobile/auth` and `/api/mobile/register` unchanged for email callers.

---

### Task 1: Server foundations

**Files:**
- Modify: `prisma/schema.prisma` (Profile: add `phoneVerifiedAt DateTime? @map("phone_verified_at")`; new model `PhoneCode` below)
- Create: `src/lib/phone-auth.ts`, `src/lib/phone-auth.test.mjs`
- Modify: `tools/wa-notifier/server.mjs` (route `POST /check-number`), `src/lib/wa-bot.ts` (`waOnWhatsApp`)
- Modify: `src/lib/email.ts` (skip `.invalid`), plus a test in `src/lib/emails/guard.test.mjs` or a new `src/lib/email-invalid.test.mjs` if `sendEmail` is not testable — then test a pure `isUndeliverable(to)` exported from a pure file.

```prisma
model PhoneCode {
  id        String    @id @default(cuid())
  phone     String                       // 10 digits
  purpose   String                       // signup | reset | link
  codeHash  String    @map("code_hash")
  attempts  Int       @default(0)
  expiresAt DateTime  @map("expires_at")
  usedAt    DateTime? @map("used_at")
  createdAt DateTime  @default(now()) @map("created_at")
  @@index([phone, purpose])
  @@map("phone_codes")
}
```

**Interfaces (Produces), all in `src/lib/phone-auth.ts`, pure (no Prisma, no Next imports; node:crypto allowed):**
- `export const CODE_TTL_MS = 600_000`, `export const CODE_MAX_TRIES = 5`
- `export type CodePurpose = 'signup' | 'reset' | 'link'`; `export function isCodePurpose(x: unknown): x is CodePurpose`
- `export function newCode(rand: () => number = Math.random): string` — 6 digits, zero-padded (use `crypto.randomInt(0, 1_000_000)` when no `rand` given)
- `export function hashCode(code: string, phone: string, purpose: CodePurpose, secret: string): string` — HMAC-SHA256 hex over `${purpose}:${phone}:${code}`
- `export function placeholderEmail(phone: string): string` → `p${phone}@phone.invalid`; `export function isPlaceholderEmail(email: string | null | undefined): boolean`
- `export function publicEmail(email: string): string | null` → null for placeholder
- `export function codeMessage(code: string): string` → the exact WhatsApp text
- `export function checkCode(row: { codeHash: string; attempts: number; expiresAt: Date; usedAt: Date | null } | null, hash: string, now: Date): 'ok' | 'wrong' | 'expired' | 'used' | 'missing' | 'locked'` — `locked` when attempts >= CODE_MAX_TRIES; compare hashes with `crypto.timingSafeEqual`.
- `src/lib/wa-bot.ts`: `export async function waOnWhatsApp(phone10: string): Promise<{ ok: true; onWhatsApp: boolean } | { ok: false; status: number; error: string }>` calling helper `POST /check-number` with `{ number: '977' + phone10 }`.
- Helper `POST /check-number` `{ number }` → 503 `{ error }` when not connected; 400 for an invalid number; else 200 `{ onWhatsApp: boolean }` using `sock.onWhatsApp(number)` (`found?.exists === true`). Log only the last 3 digits.

- [ ] Write failing tests for every pure function (exact message text, placeholder round-trip, checkCode each outcome incl. tries 4→wrong, 5→locked, used, expired, purpose binding via different hash).
- [ ] Implement; `npx prisma generate`; tests pass; `npx tsc --noEmit`; eslint on touched files; commit.

### Task 2: Server routes

**Files (create unless noted):**
- `src/app/api/mobile/phone/code/route.ts` — POST `{ phone, purpose }`
- `src/app/api/mobile/phone/register/route.ts` — POST `{ phone, name, password, code? }`
- `src/app/api/mobile/phone/reset/route.ts` — POST `{ phone, code, password }`
- `src/app/api/mobile/phone/link/route.ts` — POST `{ phone, code? }`, signed in (getCurrentUser)
- `src/app/api/mobile/google/route.ts` — POST `{ idToken }`
- `src/app/api/mobile/auth-config/route.ts` — GET → `{ google: boolean, googleServerClientId: string | null }`
- Modify `src/app/api/mobile/auth/route.ts` + `src/lib/password-login.ts`: accept `{ phone, password }` (when `phone` is present and `email` absent); add `phoneVerified` and null placeholder email to the response user. Email callers unchanged.
- Server helper: `src/lib/phone-auth-server.ts` (Prisma side: `issueCode`, `consumeCode`, `signInResponse(profile)`), tests for pure decision helpers as `.test.mjs` where logic is non-trivial (e.g. `export function pickPhoneAccount(rows, passwordMatches)` order rules).

Behaviour:
- `code`: normalise phone (400 "Enter a valid mobile number (98XXXXXXXX)"); purpose signup → if any profile has this phone with `phoneVerifiedAt` set → 409 "This number already has an account. Sign in instead."; reset → needs some profile with this phone, else 404 "No account uses this number."; link → signed in required. Then `waOnWhatsApp`: helper error → 503 (message above); not on WhatsApp → 200 `{ sent: false, onWhatsApp: false }`; else issue code (replace old for phone+purpose), send, → 200 `{ sent: true, onWhatsApp: true }`. Send failure → 503, and delete the issued code.
- `register`: name 1–80 chars, password ≥ 8; phone verified-taken → 409; if the number is on WhatsApp (ask `waOnWhatsApp`; helper error → 503) then `code` is required and must check `ok` (purpose signup) else 400 "Wrong or expired code"; mark code used; create Profile { email: placeholderEmail(phone), password bcrypt 12, name, phone, role CUSTOMER, phoneVerifiedAt: verified ? now : null }; `attributeReferral` as `/api/mobile/register` does if `referralCode` given; respond signed in (201 not needed; 200 like register).
  - If a placeholder-email profile for this phone already exists but is unverified (an earlier unconfirmed sign-up) → 409 as above too (one account per number).
- `reset`: code purpose reset must be ok; set password on the account with this phone (if several: the verified one, else the newest); respond signed in.
- `link`: signed-in user; another profile with this phone verified → 409; on WhatsApp → code (purpose link) required; set `phone`, `phoneVerifiedAt` (null if not on WhatsApp); respond `{ user }` (same user shape).
- Phone login: find all profiles with `phone` = digits (also match stored variants with +977/977/spaces: compare `normaliseNepalMobile(stored) === digits`, querying `phone: { contains: last 8 digits }` then filtering), try bcrypt on each with a password, sign into the first match (prefer verified, then newest). Failure → 401 "Wrong mobile number or password". Rate limits as constraints.
- `google`: 503 "Google sign-in is not set up yet" when not enabled; verify token (constraints); find profile by email case-insensitive; else create { email, name from token, password null, role CUSTOMER, emailVerifiedAt now }; respond signed in (user.phone may be null → the app asks for it).

- [ ] Tests for the pure helpers; route code compiles (`npx tsc --noEmit`), eslint clean, full `node --test "src/**/*.test.mjs"` passes.
- [ ] Manual check on a local dev server (`npx next dev -p 3142`, local DB is shared: create only accounts with phone `9800000xxx` test numbers and delete them after; do not call the WhatsApp helper — it is not running locally, so expect the 503 path and the not-configured path).
- [ ] Commit.

### Task 3: App screens (Flutter, `D:/nextjs/balapasa/balapasa_app-chat-bot`, branch `chat-bot`)

**Files:** `lib/screens/login_screen.dart`, `lib/screens/register_screen.dart`, new `lib/screens/phone_code_screen.dart`, new `lib/screens/forgot_password_screen.dart`, new `lib/screens/add_phone_screen.dart`, `lib/services/auth_service.dart` (AuthController), `pubspec.yaml` (`google_sign_in`), tests under `test/`.

- Login: "Mobile number" field first (prefix `+977`, digits keyboard) + password + "Sign in"; text button "Use email instead" toggles to the existing email field; "Forgot password?" → forgot screen; "Continue with Google" button only when `GET /api/mobile/auth-config` says `google: true` (uses `GoogleSignIn(serverClientId: ...)`, sends `idToken` to `/api/mobile/google`); "Continue as guest" stays.
- Register: Mobile number (required, first), Full name, Password (8+), optional Email is NOT collected (removed); terms checkbox stays. "Create account" → POST code (signup): `sent:true` → code screen → POST register with code; `sent:false,onWhatsApp:false` → POST register without code (show a short note "We could not find WhatsApp on this number, so it is saved unconfirmed"). Errors shown in a SnackBar.
- Code screen: 6 boxes / single field, "We sent a code on WhatsApp to +977 98XXXXXXXX", resend after 30 s, auto-submit at 6 digits.
- Forgot: phone → code (reset) → new password → signed in.
- After any sign-in where `user.phone` is null (Google, old email accounts): push AddPhone screen (required for Google sign-ups; old email accounts may "Skip for now"): phone → code (link) or unconfirmed when not on WhatsApp.
- Account screen shows the phone when `user.email` is null.
- On success: `Navigator.pushNamedAndRemoveUntil(context, '/main', (_) => false)` (as today).
- `flutter analyze` clean, `flutter test` passes (add widget tests for the login toggle and the register validation), release APK builds.

### Task 4: Owner steps (in the final report, not code)

Google key: Firebase console project `balapasa-c13dd` → Project settings → app `com.balapasa.userapp` → add the SHA-1 of the release (and debug) keystore → Authentication → Sign-in method → enable Google → download nothing; copy the Web client ID (auto-created "Web client (auto created by Google Service)") → server `.env.local`: `GOOGLE_OAUTH_SERVER_CLIENT_ID=<web client id>` and `GOOGLE_OAUTH_CLIENT_IDS=<web client id>` → `pm2 restart balapasa --update-env`.
