/**
 * The driver of the complete verification: every route x state x preset x width, in the session
 * each needs, one frozen picture and one manifest line per cell, so nobody types a thousand
 * browse commands or fills a table by hand.
 *
 *   node scripts/look/sweep.mjs --presets aurora,bolt --widths 360,1440 --out <dir>
 *        [--phase A|B] [--only <route> [--state <name>]] [--switch-on] [--like <snapshot.json>] [--base http://localhost:3000]
 *        [--via-route --admin-cookie <token>]
 *
 * For each preset it publishes the Marketplace layout on the local database
 * (set-draft.mjs --publish --shell marketplace --preset <name>); for each route of routes.mjs
 * (routesFor, signed in, with the switch as --switch-on says) and each of its states
 * (sweep-rules' cellsFor gives the session), and each width, it calls shoot.mjs with
 * --expect-shell marketplace and appends one line to <dir>/manifest.jsonl:
 *   { route, state, preset, width, session, status, httpStatus, shell, picture, findings, reason, at }
 * `status` is pass, findings, failed (wrong shell, wrong HTTP status or no picture, whatever the
 * page check said) or not-prepared (a state whose data nobody sets up yet; prepareState says why).
 *
 * --phase B takes only the routes that have a Phase B form; --phase A (the default) takes every
 * route, since each has a Phase A form. --only takes one route, by its pattern ('/products/[slug]')
 * or its address ('/'). {category} and {word} in a state's address come from --like.
 *
 * It ends with set-draft.mjs --restore, also when it stops on an error or Ctrl-C.
 * Local only.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { config } from 'dotenv'
import { assertLocalOnly } from '../vendor/local-only.mjs'
import { isLocalBase } from '../vendor/storefront-snapshot.mjs'
import { routesFor, ROUTES } from './routes.mjs'
import { cellsFor, prepareState, expectedStatus, manifestLine, fillAddress, productPick } from './sweep-rules.mjs'
import { pictureName } from './shoot-rules.mjs'
import { shoot } from './shoot.mjs'

config({ path: '.env.local', quiet: true })
assertLocalOnly('the sweep')

const argv = process.argv.slice(2)
const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
const list = name => (arg(name) ?? '').split(',').map(s => s.trim()).filter(Boolean)
const base = (arg('--base') ?? 'http://localhost:3000').replace(/\/+$/, '')
const presets = list('--presets'), widths = list('--widths').map(Number), out = arg('--out')
if (!presets.length || !widths.length || !out) {
  console.error('usage: sweep.mjs --presets <list> --widths <list> --out <dir> [--phase A|B] [--only <route>] [--switch-on] [--like <snapshot.json>]')
  process.exit(2)
}
if (!isLocalBase(base)) { console.error('refusing: --base must be a local server'); process.exit(2) }
const phase = arg('--phase') ?? 'A'
const only = arg('--only')
const onlyState = arg('--state')
const switchOn = argv.includes('--switch-on')
const snapshotPicks = arg('--like') ? JSON.parse(fs.readFileSync(arg('--like'), 'utf8')).picks ?? {} : {}
const PICKS_FILE = '.superpowers/sdd/2026-11-30-marketplace-look/look-picks.json'
const lookPicks = fs.existsSync(PICKS_FILE) ? JSON.parse(fs.readFileSync(PICKS_FILE, 'utf8')) : {}
const routeArgs = argv.includes('--via-route') ? ['--via-route', '--base', base, '--admin-cookie', arg('--admin-cookie')] : []

function setDraft(args) {
  const run = spawnSync(process.execPath, ['scripts/look/set-draft.mjs', ...args, ...routeArgs], { encoding: 'utf8' })
  process.stdout.write(run.stdout)
  process.stderr.write(run.stderr)
  if (run.status !== 0) throw new Error(`set-draft.mjs ${args.join(' ')} failed`)
}
let restored = false
function restore() {
  if (restored) return
  restored = true
  try { setDraft(['--restore']) } catch (err) { console.error(`${err.message}: run node scripts/look/set-draft.mjs --restore by hand`) }
}
process.on('SIGINT', () => { restore(); process.exit(130) })

const routes = ROUTES
  .filter(r => phase !== 'B' || r.phase === 'B')
  .filter(r => switchOn || r.needs !== 'switch')
  .filter(r => !only || r.path === only)
if (!routes.length) {
  // Git Bash turns a bare "/" into a Windows path: run with MSYS_NO_PATHCONV=1 there.
  console.error(`no route matches --only ${only}${phase === 'B' ? ' in phase B' : ''}${switchOn ? '' : ' with the switch off'}`)
  process.exit(2)
}

fs.mkdirSync(out, { recursive: true })
const manifest = path.join(out, 'manifest.jsonl')
const pictures = path.join(out, 'shots')
const tally = {}
try {
  for (const preset of presets) {
    setDraft(['--publish', '--shell', 'marketplace', '--preset', preset])
    for (const route of routes) {
      for (const { state, session } of cellsFor(route).filter(c => !onlyState || c.state === onlyState)) {
        const prep = prepareState(route, state)
        const at = () => new Date().toISOString()
        // Whatever the state needs and nobody has: the cell is recorded as not prepared, never
        // opened as some other page.
        let note = prep.ready ? null : prep.note
        const picks = { ...(prep.params ?? {}) }
        if (!note && prep.pick) {
          const pick = productPick(prep.pick, lookPicks)
          if (pick.note) note = pick.note
          else picks.slug = pick.slug
        }
        let address = null
        if (!note) {
          const [concrete] = routesFor({ switchOn: true, signedIn: true, checkoutLive: true }, { routes: [route], picks })
          address = fillAddress(concrete.path, prep.query, snapshotPicks)
          if (address === null) note = `its address needs a pick from a storefront snapshot (${prep.query}): pass --like <snapshot.json>`
        }
        let localStorage = prep.localStorage ?? null
        if (!note && prep.cart) {
          if (!lookPicks.cartItem) note = 'a filled cart needs the look seed: run scripts/look/seed-look.mjs'
          else localStorage = { balapasa_cart: JSON.stringify([lookPicks.cartItem]) }
        }
        if (note) {
          for (const width of widths) {
            const line = { route: route.path, state, preset, width, session, status: 'not-prepared', httpStatus: null, shell: null, picture: null, findings: [], reason: note, at: at() }
            fs.appendFileSync(manifest, JSON.stringify(line) + '\n')
            tally[line.status] = (tally[line.status] ?? 0) + 1
            console.log(`not-prepared ${preset} ${width} ${session} ${route.path} [${state}]: ${note}`)
          }
          continue
        }
        const url = `${base}${address}`
        for (const width of widths) {
          const picture = path.join(pictures, pictureName({ preset, width, session, route: route.path, state }))
          const shot = await shoot({ url, width, out: picture, expectShell: 'marketplace', session, localStorage })
          const line = manifestLine({
            route: route.path, state, preset, width, session, shot, pictureExists: !!shot.picture && fs.existsSync(shot.picture),
            expected: expectedStatus(route, state), at: at(),
          })
          fs.appendFileSync(manifest, JSON.stringify(line) + '\n')
          tally[line.status] = (tally[line.status] ?? 0) + 1
          console.log(`${line.status.padEnd(12)} ${preset} ${width} ${session} ${route.path} [${state}]${line.reason ? `: ${line.reason}` : ''}`)
        }
      }
    }
  }
} catch (err) {
  console.error(`STOPPED: ${err.message}`)
  process.exitCode = 1
} finally {
  restore()
  console.log(`manifest: ${manifest}; ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(', ') || 'no cells'}`)
}
