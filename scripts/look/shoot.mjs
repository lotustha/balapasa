/**
 * One picture of one page, frozen and masked, with the layout checked and the page check run.
 *
 *   node scripts/look/shoot.mjs --url <local address> --width <px> --out <png>
 *        [--expect-shell marketplace|classic] [--session signed-out|customer|admin] [--mask <selector,...>]
 *        [--height <px>] [--local-storage <json>]
 *
 * It drives the gstack browse tool (one shared browser): sets the window, signs the browser in as
 * the session asks (signed out; the look seed's customer; the first local admin), opens the page,
 * hides the development overlay, injects shoot-rules' FREEZE_CSS, waits for fonts and for every
 * picture in view, covers with a flat block every element of the live masks (LIVE_MASKS plus
 * --mask), reads data-shell, runs page-audit.js and takes the picture.
 *
 * The picture is the window (360 by 800, or 900 high from 768 wide), not the whole page: the
 * browse tool shrinks a whole-page picture to fit 2000px, which turns a long phone page into a
 * strip too narrow to look at. The page check covers the whole page either way.
 *
 * It prints one JSON line, { url, width, session, status, shell, who, picture, findings }, and
 * exits 1 when --expect-shell is given and the page's data-shell differs, when the page says the
 * browser is not in the session asked for (`who`, from GET /api/auth/me inside the page), or when
 * the page or the picture could not be had. `status` is the HTTP status of the address for that session, asked with the
 * same sign-in and no redirect followed.
 *
 * Local only: assertLocalOnly, and a non-local address is refused. It reads nothing but pages.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import pg from 'pg'
import { SignJWT } from 'jose'
import { assertLocalOnly, databaseUrl } from '../vendor/local-only.mjs'
import { isLocalBase } from '../vendor/storefront-snapshot.mjs'
import { FREEZE_CSS, maskCss, masksFor, sessionFailure, shellFailure } from './shoot-rules.mjs'

config({ path: '.env.local', quiet: true })

export const BROWSE = path.join(os.homedir(), '.claude/skills/gstack/browse/dist/browse.exe')
const SCRATCH = '.superpowers/sdd/2026-11-30-marketplace-look'
const SESSION_FILE = path.join(SCRATCH, '.shoot-session.json')
const AUDIT = fileURLToPath(new URL('./page-audit.js', import.meta.url))
export const CUSTOMER_EMAIL = 'seed-look-customer@example.invalid'

/** Runs a list of browse commands in one go; → the tool's output. */
export function chain(commands, timeout = 180_000) {
  return execFileSync(BROWSE, ['chain'], { input: JSON.stringify(commands), encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 })
}
/** The value of each [js] line of a chain's output, in order. */
const jsResults = out => [...out.matchAll(/^\[js\] (.*)$/gm)].map(m => m[1])

/** A one-hour session token for the profile with that email, or the first local admin. */
export async function tokenFor(session) {
  if (session === 'signed-out') return null
  const db = new pg.Client({ connectionString: databaseUrl() })
  await db.connect()
  try {
    const row = session === 'admin'
      ? (await db.query(`SELECT id, email, role, name FROM profiles WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1`)).rows[0]
      : (await db.query('SELECT id, email, role, name FROM profiles WHERE email = $1', [CUSTOMER_EMAIL])).rows[0]
    if (!row) throw new Error(session === 'admin' ? 'no local admin' : `no ${CUSTOMER_EMAIL}: run scripts/look/seed-look.mjs`)
    const secret = new TextEncoder().encode(process.env.JWT_SECRET ?? 'development-only-secret-not-for-production')
    return await new SignJWT({ sub: row.id, email: row.email, role: row.role, name: row.name ?? undefined })
      .setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').setIssuedAt().sign(secret)
  } finally {
    await db.end()
  }
}

/**
 * The browse commands that put the shared browser in `session`, run before every picture: the
 * browser is shared, so whatever signed it in last (another tool, a person) is never trusted.
 * The cookie is first overwritten (a login's cookie is httpOnly and cannot be removed from the
 * page), then removed, then set to the session's token. A token is minted once per session and
 * reused for 50 minutes. → { token, commands }. The page itself then confirms who it is
 * (GET /api/auth/me) and a picture in the wrong session is a failure (sessionFailure).
 */
export async function signInAs(origin, session) {
  let tokens = {}
  try { tokens = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) } catch { /* first use */ }
  let token = null
  if (session !== 'signed-out') {
    const kept = tokens[session]
    if (kept && Date.now() - kept.at < 50 * 60_000) token = kept.token
    else {
      token = await tokenFor(session)
      tokens[session] = { token, at: Date.now() }
      fs.mkdirSync(SCRATCH, { recursive: true })
      fs.writeFileSync(SESSION_FILE, JSON.stringify(tokens))
    }
  }
  const commands = [
    ['goto', `${origin}/robots.txt`],
    ['cookie', 'auth-token=signed-out'],
    ['js', "document.cookie = 'auth-token=; Max-Age=0; path=/'; 1"],
  ]
  if (token) commands.push(['cookie', `auth-token=${token}`])
  return { token, commands }
}

// The browse tool runs code that contains `await` as the body of an async function, so this is a
// body ending in `return`, not an expression.
const settle = masks => `
  document.querySelector('[role=dialog][aria-modal=true] button[aria-label=Close]')?.click();
  if (!document.getElementById('shoot-freeze')) {
    const s = document.createElement('style'); s.id = 'shoot-freeze';
    s.textContent = ${JSON.stringify(FREEZE_CSS + maskCss(masks))} + 'nextjs-portal{display:none!important}';
    document.head.appendChild(s);
  }
  await document.fonts.ready;
  // Parts that arrive late (a viewers count, the hero's trending card) are covered by the same
  // rules when they come; a moment is left for them.
  await new Promise(r => setTimeout(r, 1500));
  // The store's welcome popup opens 900ms after hydration, often after the first click above.
  document.querySelector('[role=dialog][aria-modal=true] button[aria-label=Close]')?.click();
  const inView = [...document.images].filter(i => { const r = i.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0 });
  await Promise.race([Promise.all(inView.map(i => i.complete ? 1 : new Promise(r => { i.onload = i.onerror = r }))), new Promise(r => setTimeout(r, 8000))]);
  let masked = 0;
  for (const sel of ${JSON.stringify(masks)}) {
    let found = []; try { found = [...document.querySelectorAll(sel)] } catch { continue }
    // Marked so the page check leaves the grey blocks out.
    for (const el of found) { el.setAttribute('data-shoot-mask', ''); masked++ }
  }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  // Who the browser really is, asked by the page with its own cookie.
  let who = null;
  try { const r = await fetch('/api/auth/me', { cache: 'no-store' }); const j = await r.json(); who = { role: j.role ?? null, email: j.email ?? null } } catch {}
  return JSON.stringify({ shell: document.querySelector('[data-shell]')?.getAttribute('data-shell') ?? null, masked, who });`

/** One picture: → { url, width, session, status, shell, picture, findings, masked, error? }. */
export async function shoot({ url, width, out, expectShell = null, session = 'signed-out', mask = null, height = null, localStorage = null }) {
  const origin = new URL(url).origin
  const { token, commands: signIn } = await signInAs(origin, session)
  const result = { url, width, session, status: null, shell: null, picture: null, findings: [] }
  // A reused connection the dev server has dropped fails a fetch now and then: asked twice, a
  // GET changes nothing.
  for (let tries = 1; tries <= 2 && result.status === null; tries++) {
    try {
      const res = await fetch(url, { redirect: 'manual', headers: token ? { cookie: `auth-token=${token}` } : {} })
      result.status = res.status
      await res.arrayBuffer()
    } catch (err) {
      if (tries === 2) {
        result.error = `could not open ${url}: ${err.cause?.code ?? err.message}`
        return result
      }
    }
  }
  const h = height ?? (width >= 768 ? 900 : 800)
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
  if (fs.existsSync(out)) fs.rmSync(out)
  const commands = [['viewport', `${width}x${h}`], ...signIn]
  if (localStorage) {
    for (const [k, v] of Object.entries(localStorage)) commands.push(['js', `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)}); 1`])
  }
  commands.push(['goto', url], ['wait', '--networkidle'], ['js', "window.scrollTo(0, 0); 1"], ['js', settle(masksFor(mask))])
  let out1 = ''
  try { out1 = chain(commands) } catch (err) { out1 = String(err.stdout ?? '') + String(err.message ?? '') }
  let state = null
  try { state = JSON.parse(jsResults(out1).at(-1)) } catch { /* below */ }
  if (!state) {
    result.error = `the page did not settle: ${out1.slice(-300)}`
    return result
  }
  result.shell = state.shell
  result.masked = state.masked
  result.who = state.who
  const wrongSession = sessionFailure({ session, who: state.who })
  if (wrongSession) result.sessionFailure = wrongSession
  let out2 = ''
  // Forward slashes: the browse tool drops backslashes from what it is given.
  const slashed = file => path.resolve(file).replace(/\\/g, '/')
  // Marked again just before the check: a live part that arrived or was re-rendered after the
  // first marking (a sale timer's slot gets its digits in an effect) is grey in the picture by
  // the mask's CSS, and must be left out of the check too.
  const remark = `for (const sel of ${JSON.stringify(masksFor(mask))}) { try { document.querySelectorAll(sel).forEach(el => el.setAttribute('data-shoot-mask', '')) } catch {} } 1`
  try { out2 = chain([['js', remark], ['eval', slashed(AUDIT)], ['screenshot', '--viewport', slashed(out)]]) } catch (err) { out2 = String(err.stdout ?? '') + String(err.message ?? '') }
  const auditLine = /^\[eval\] (.*)$/m.exec(out2)?.[1]
  try { result.findings = JSON.parse(auditLine) } catch { result.error = `the page check gave no list: ${String(auditLine).slice(0, 200)}` }
  if (fs.existsSync(out)) result.picture = out.replace(/\\/g, '/')
  else result.error = result.error ?? 'no picture was saved'
  const failure = shellFailure({ expected: expectShell, found: result.shell })
  if (failure) result.failure = failure
  return result
}

// ── Command line ────────────────────────────────────────────────────────────────────────────────
if (import.meta.main) {
  const argv = process.argv.slice(2)
  const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
  assertLocalOnly('shoot')
  const url = arg('--url'), width = Number(arg('--width')), out = arg('--out')
  if (!url || !width || !out) {
    console.error('usage: shoot.mjs --url <local address> --width <px> --out <png> [--expect-shell marketplace|classic] [--session <name>] [--mask <selectors>]')
    process.exit(2)
  }
  if (!isLocalBase(new URL(url).origin)) { console.error('refusing: --url must be a local server'); process.exit(2) }
  const session = arg('--session') ?? 'signed-out'
  if (!['signed-out', 'customer', 'admin'].includes(session)) { console.error(`unknown session ${session}`); process.exit(2) }
  const expectShell = arg('--expect-shell')
  const result = await shoot({
    url, width, out, expectShell, session, mask: arg('--mask'), height: arg('--height') ? Number(arg('--height')) : null,
    localStorage: arg('--local-storage') ? JSON.parse(arg('--local-storage')) : null,
  })
  const failure = result.sessionFailure ?? result.failure ?? null
  console.log(JSON.stringify({ url: result.url, width, session, status: result.status, shell: result.shell, who: result.who ?? null, picture: result.picture, masked: result.masked,
    findings: result.findings, ...(result.error ? { error: result.error } : {}), ...(failure ? { failure } : {}) }))
  if (failure || result.error || !result.picture) process.exitCode = 1
}
