// Host-side smoke harness: boots @dsh-external/dsh-quota-cards with mock
// cordis services and drives its HTTP handlers like the real webServer would.
// Uses the real credentials file and real upstream APIs.
import { readFileSync } from 'node:fs'
import { plugin } from './plugin-locator.mjs'
// The real SettingsConflictError class (resolved from the profile tree so the
// instanceof check in the plugin's save handler matches the real one).
const settingsModule = await import(
  'file:///C:/Users/Administrator/.dsh/profiles/node_modules/@deepseek-ai/dsh-settings/lib/index.js'
)
const { SettingsConflictError } = settingsModule

const module = plugin

// ---- tiny credential provider backed by the real .credentials.yaml ----
const credLines = readFileSync('C:/Users/Administrator/.dsh/.credentials.yaml', 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean)
const credStore = new Map()
for (const line of credLines) {
  const idx = line.indexOf(':')
  if (idx > 0) credStore.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim())
}

const credentials = {
  async resolve(ref) {
    const value = credStore.get(String(ref))
    return value ? { value, source: '.credentials.yaml' } : undefined
  },
  async describe(ref) {
    const value = credStore.get(String(ref))
    return { configured: Boolean(value), writable: false, ...(value ? { source: '.credentials.yaml' } : {}) }
  },
}

// ---- settings provider: registers one namespace, schema-validated ----
let nsSchema = null
let nsValue = null
let nsRevision = 0
const watchers = new Set()
const settings = {
  writable: true,
  register(ns, schema) {
    nsSchema = schema
    nsValue = schema({})
    return {
      get: () => nsValue,
      watch: (fn) => { watchers.add(fn); return () => watchers.delete(fn) },
    }
  },
  describe() {
    return [{ ns: 'quota-cards', schema: nsSchema && nsSchema.toJSON ? nsSchema.toJSON() : {}, value: nsValue, revision: nsRevision }]
  },
  async replace(ns, value, expectedRevision) {
    if (expectedRevision !== nsRevision) {
      throw new SettingsConflictError(ns, expectedRevision, nsRevision)
    }
    nsValue = nsSchema(value)
    nsRevision += 1
    for (const fn of [...watchers]) void fn(nsValue)
  },
}

// ---- sessions + default model ----
const sessions = {
  get() {
    return { requestHeader: () => ({ config: { provider: 'opencode-go', model: 'mimo-v2.5-pro' } }) }
  },
}
const agentDefaultModel = {
  currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-flash' }),
}

// ---- webServer ----
const routes = new Map()
const webServer = {
  register({ kind, path, handler }) {
    routes.set(path, handler)
    return () => routes.delete(path)
  },
}

// ---- ctx ----
const effects = []
const ctx = {
  settings,
  credentials,
  sessions,
  agentDefaultModel,
  logger: { warn: (...a) => console.warn('[host]', ...a), info: () => {}, error: (...a) => console.error('[host]', ...a) },
  inject(services, callback) {
    if (services.includes('webServer')) callback({ webServer, effect: (fn) => effects.push(fn) })
  },
  effect(fn) { effects.push(fn) },
}

// ---- fake req/res ----
function makeReq({ method = 'GET', url = '/', headers = {}, body } = {}) {
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:3080', ...headers },
    socket: {},
    once() {},
    removeListener() {},
  }
  if (body !== undefined) {
    const buffer = Buffer.from(JSON.stringify(body))
    req.headers['content-type'] = 'application/json'
    req[Symbol.asyncIterator] = async function* () {
      yield buffer
    }
  }
  return req
}
function makeRes() {
  const res = {
    _status: 200,
    _headers: {},
    _body: '',
    setHeader(k, v) { this._headers[k] = v },
    writeHead(status) { this._status = status },
    end(bytes) { this._body = bytes.toString('utf8') },
  }
  return res
}
async function request(path, opts) {
  const pathname = new URL(opts && opts.url ? opts.url : path, 'http://127.0.0.1').pathname
  const handler = routes.get(pathname)
  if (!handler) throw new Error(`no route for ${pathname}`)
  const req = makeReq(opts)
  const res = makeRes()
  await handler(req, res)
  let parsed = null
  try { parsed = JSON.parse(res._body) } catch { parsed = res._body }
  return { status: res._status, body: parsed }
}

// ---- boot ----
await module.apply(ctx)
for (const fn of effects) fn()

// ---- assertions ----
let failed = 0
function check(name, cond, extra = '') {
  if (cond) console.log(`  ✓ ${name}`)
  else { failed += 1; console.error(`  ✗ ${name} ${extra}`) }
}

console.log('1) settings GET')
const s = await request('/_dsh/quota-cards/api/settings', { url: '/_dsh/quota-cards/api/settings' })
check('status 200', s.status === 200, JSON.stringify(s))
check('defaults materialized', s.body.value.settings.value.deepseek.intervalMin === 10 && s.body.value.settings.value.opencode.credential === 'OPENCODE_GO_API_KEY')
check('credential states', s.body.value.credentials.opencode.configured === true && s.body.value.credentials.deepseek.configured === false, JSON.stringify(s.body.value.credentials))

console.log('2) quota for opencode-go (real key, real upstream)')
const q = await request('/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go', { url: '/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go' })
check('status 200', q.status === 200, JSON.stringify(q.body).slice(0, 300))
check('kind=opencode', q.body.value.kind === 'opencode')
check('configured=true', q.body.value.configured === true)
check('data has windows', q.body.value.data && q.body.value.data.rolling && q.body.value.data.weekly && q.body.value.data.monthly, JSON.stringify(q.body.value.data))
check('interval 10min', q.body.value.intervalMs === 600000)

console.log('3) cache hit (second call does not refetch — fetchedAt equal)')
const q2 = await request('/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go', { url: '/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go' })
check('cached fetchedAt stable', q2.body.value.fetchedAt === q.body.value.fetchedAt)

console.log('4) force refresh bypasses cache')
const q3 = await request('/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go&force=1', { url: '/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go&force=1' })
check('fetchedAt advanced', q3.body.value.fetchedAt > q.body.value.fetchedAt)

console.log('5) quota for deepseek-official (key missing in credentials file)')
const d = await request('/_dsh/quota-cards/api?sessionId=s-2&provider=deepseek-official', { url: '/_dsh/quota-cards/api?sessionId=s-2&provider=deepseek-official' })
check('status 200', d.status === 200)
check('kind=deepseek', d.body.value.kind === 'deepseek')
check('configured=false (no key in file)', d.body.value.configured === false, JSON.stringify(d.body.value).slice(0, 200))

console.log('6) unsupported provider')
const u = await request('/_dsh/quota-cards/api?sessionId=s-3&provider=anthropic', { url: '/_dsh/quota-cards/api?sessionId=s-3&provider=anthropic' })
check('kind=unsupported', u.body.value.kind === 'unsupported')

console.log('7) settings save round-trip')
const before = await request('/_dsh/quota-cards/api/settings', { url: '/_dsh/quota-cards/api/settings' })
const rev = before.body.value.settings.revision
const save = await request('/_dsh/quota-cards/api/settings', {
  method: 'POST',
  url: '/_dsh/quota-cards/api/settings',
  body: { action: 'save', expectedRevision: rev, value: { deepseek: { credential: 'DEEPSEEK_API_KEY', intervalMin: 5 }, opencode: { credential: 'OPENCODE_GO_API_KEY', intervalMin: 30 } } },
  headers: { origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' },
})
check('save ok', save.status === 200 && save.body.ok === true, JSON.stringify(save.body).slice(0, 200))
check('interval persisted', save.body.value.settings.value.deepseek.intervalMin === 5 && save.body.value.settings.value.opencode.intervalMin === 30)

console.log('8) same-origin POST guard')
const cross = await request('/_dsh/quota-cards/api/settings', {
  method: 'POST',
  url: '/_dsh/quota-cards/api/settings',
  body: { action: 'save', expectedRevision: rev, value: {} },
  headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
})
check('cross-site rejected 403', cross.status === 403, `status=${cross.status}`)

console.log('8b) stale revision rejected as 409 settings-conflict')
const stale = await request('/_dsh/quota-cards/api/settings', {
  method: 'POST',
  url: '/_dsh/quota-cards/api/settings',
  body: { action: 'save', expectedRevision: rev, value: { deepseek: { credential: 'X', intervalMin: 10 }, opencode: { credential: 'Y', intervalMin: 10 } } },
  headers: { origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' },
})
check('409 with settings-conflict code', stale.status === 409 && stale.body.error.code === 'settings-conflict', `status=${stale.status} ${JSON.stringify(stale.body).slice(0, 120)}`)

console.log('8c) read-only settings provider refuses saves')
settings.writable = false
const readOnly = await request('/_dsh/quota-cards/api/settings', {
  method: 'POST',
  url: '/_dsh/quota-cards/api/settings',
  body: { action: 'save', expectedRevision: 1, value: {} },
  headers: { origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' },
})
check('403 settings-read-only', readOnly.status === 403 && readOnly.body.error.code === 'settings-read-only', `status=${readOnly.status}`)
settings.writable = true

console.log('9) settings change invalidates the host cache (new interval applies immediately)')
// The save above switched opencode interval to 30 min AND fired settings.watch.
const afterSave = await request('/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go', { url: '/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go' })
check('no stale cache after settings change', afterSave.body.value.intervalMs === 30 * 60 * 1000 && afterSave.body.value.fetchedAt > q3.body.value.fetchedAt, JSON.stringify(afterSave.body.value).slice(0, 160))

console.log('10) concurrent readouts share one in-flight fetch')
const [c1, c2] = await Promise.all([
  request('/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go&force=1', { url: '/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go&force=1' }),
  request('/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go&force=1', { url: '/_dsh/quota-cards/api?sessionId=s-1&provider=opencode-go&force=1' }),
])
check('both settled with identical readout', c1.status === 200 && c2.status === 200 && c1.body.value.fetchedAt === c2.body.value.fetchedAt && c1.body.value.data !== null, JSON.stringify([c1.body.value.fetchedAt, c2.body.value.fetchedAt]))

console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`)
process.exitCode = failed === 0 ? 0 : 1
await new Promise((resolve) => setTimeout(resolve, 250))
