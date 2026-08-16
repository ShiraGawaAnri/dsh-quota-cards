/**
 * @dsh-external/dsh-quota-cards — host half.
 *
 * A DSH profile bundle that answers account-quota questions for the browser
 * composer card:
 *
 *   - DeepSeek:  GET https://api.deepseek.com/user/balance  (Bearer key)
 *   - OpenCode Go: GET https://opencode.ai/zen/go/v1/usage (Bearer key)
 *
 * The browser never sees a credential value: it only ever asks
 * `/api?provider=deepseek-official` (or any provider id containing
 * `deepseek` / `opencode`) and receives the already-fetched readout. The
 * credential REFERENCE (an env-style name such as `DEEPSEEK_API_KEY`) lives in
 * the plugin's own Settings namespace and is resolved per operation through
 * `ctx.credentials`, exactly like the shipped vision-toolkit plugin.
 *
 * The refresh cadence is a per-provider interval (1/5/10/30/60 minutes)
 * configured in Settings; the host caches each provider's readout for that
 * interval, and a manual refresh (`force=1`) bypasses the cache.
 *
 * Routes (all same-origin, credentials never leave the host):
 *   GET  /_dsh/quota-cards/api?sessionId=&provider=&force=
 *   GET  /_dsh/quota-cards/api/settings
 *   POST /_dsh/quota-cards/api/settings   { action: 'save', expectedRevision, value }
 *
 * @module @dsh-external/dsh-quota-cards
 */

import z from 'schemastery'
import { SettingsConflictError, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { credentialRef } from '@deepseek-ai/dsh-credentials'

export const name = '@dsh-external/dsh-quota-cards'

/** Hard dependencies; the plugin parks until the host composition provides them. */
export const inject = ['settings', 'credentials', 'sessions', 'agentDefaultModel']

/** Settings document namespace owned by this plugin. */
export const QUOTA_SETTINGS_NAMESPACE = settingsNamespace('quota-cards')

/** The refresh intervals the Settings UI offers, in minutes. */
export const INTERVAL_MINUTES = [1, 5, 10, 30, 60]

export const DEFAULT_INTERVAL_MIN = 10
export const DEFAULT_DEEPSEEK_CREDENTIAL = 'DEEPSEEK_API_KEY'
export const DEFAULT_OPENCODE_CREDENTIAL = 'OPENCODE_GO_API_KEY'

/** Configuration schema with the documented defaults. */
export const Config = z.object({
  deepseek: z.object({
    /** DSH Credential reference holding the DeepSeek API key. */
    credential: z.string().default(DEFAULT_DEEPSEEK_CREDENTIAL),
    /** Auto-refresh period for the DeepSeek balance card, in minutes. */
    intervalMin: z.union(INTERVAL_MINUTES).default(DEFAULT_INTERVAL_MIN),
  }),
  opencode: z.object({
    /** DSH Credential reference holding the OpenCode Go (zen) API key. */
    credential: z.string().default(DEFAULT_OPENCODE_CREDENTIAL),
    /** Auto-refresh period for the OpenCode Go card, in minutes. */
    intervalMin: z.union(INTERVAL_MINUTES).default(DEFAULT_INTERVAL_MIN),
  }),
})

export const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance'
export const OPENCODE_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage'

const API_ROUTE = '/_dsh/quota-cards/api'
const API_SETTINGS_ROUTE = '/_dsh/quota-cards/api/settings'
const FETCH_TIMEOUT_MS = 12000

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Classify a provider route id into the quota source it maps to. */
export function classifyProvider(provider) {
  const p = String(provider || '').toLowerCase()
  if (p.includes('deepseek')) return 'deepseek'
  if (p.includes('opencode')) return 'opencode'
  return 'unsupported'
}

// --- fetch helpers ---------------------------------------------------------

/**
 * Fetch the DeepSeek balance document.
 * @returns a normalized readout; throws on transport/HTTP failure.
 */
async function fetchDeepSeekBalance(key, signal) {
  const response = await fetch(DEEPSEEK_BALANCE_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
      'User-Agent': 'dsh-quota-cards/1.0',
    },
    signal,
  })
  if (!response.ok) {
    throw new Error(`DeepSeek balance API returned HTTP ${response.status}`)
  }
  const body = await response.json()
  const infos = Array.isArray(body && body.balance_infos) ? body.balance_infos : []
  return {
    isAvailable: body && body.is_available === true,
    balanceInfos: infos.map((info) => ({
      currency: typeof info.currency === 'string' ? info.currency : 'CNY',
      totalBalance: Number(info.total_balance),
      grantedBalance: Number(info.granted_balance),
      toppedUpBalance: Number(info.topped_up_balance),
    })),
  }
}

/** Normalize one OpenCode quota window (`rolling` / `weekly` / `monthly`). */
function opencodeWindow(raw) {
  if (!isRecord(raw)) return null
  return {
    status: typeof raw.status === 'string' ? raw.status : 'unknown',
    percent: typeof raw.percent === 'number' && Number.isFinite(raw.percent) ? raw.percent : null,
    resetsAt: typeof raw.resetsAt === 'string' ? raw.resetsAt : null,
  }
}

/**
 * Fetch the OpenCode Go usage document (5-hour rolling / weekly / monthly
 * windows; `percent` is the USED share of the window).
 * @returns a normalized readout; throws on transport/HTTP failure.
 */
async function fetchOpencodeUsage(key, signal) {
  const response = await fetch(OPENCODE_USAGE_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
      'User-Agent': 'dsh-quota-cards/1.0',
    },
    signal,
  })
  if (!response.ok) {
    throw new Error(`OpenCode Go usage API returned HTTP ${response.status}`)
  }
  const body = await response.json()
  const usage = isRecord(body) && isRecord(body.usage) ? body.usage : {}
  return {
    rolling: opencodeWindow(usage.rolling),
    weekly: opencodeWindow(usage.weekly),
    monthly: opencodeWindow(usage.monthly),
  }
}

// --- plugin body -----------------------------------------------------------

export function apply(ctx, config = {}) {
  const settings = ctx.settings.register(QUOTA_SETTINGS_NAMESPACE, Config, {
    base: config,
    applies: 'live',
  })

  // Per-provider readout cache: one entry per quota source, TTL = the
  // provider's configured interval. A failed readout is cached too, so a
  // flaky upstream does not get hammered by every card mount; the manual
  // refresh (`force`) bypasses the cache and retries immediately. Transient
  // failures (client abort / timeout) get a short TTL so they cannot poison
  // the card for the whole interval. The cache is dropped whenever the
  // plugin's settings change, so a new credential/interval applies at once.
  const cache = new Map()
  const TRANSIENT_ERROR_TTL_MS = 30 * 1000
  // In-flight dedup: concurrent readouts for the same source share one
  // upstream fetch (multiple tabs/cards, force overlapping auto-refresh).
  const inflight = new Map()

  ctx.effect(() => settings.watch(() => { cache.clear() }), 'dsh-quota-cards: cache invalidation')

  /** Resolve one provider's settings slice with its interval defaulted. */
  function providerConfig(kind) {
    const value = settings.get() || {}
    const section = isRecord(value[kind]) ? value[kind] : {}
    return {
      credential: String(section.credential || (
        kind === 'deepseek' ? DEFAULT_DEEPSEEK_CREDENTIAL : DEFAULT_OPENCODE_CREDENTIAL
      )),
      intervalMin: INTERVAL_MINUTES.includes(section.intervalMin)
        ? section.intervalMin
        : DEFAULT_INTERVAL_MIN,
    }
  }

  async function resolveCredential(refName) {
    if (!refName) return null
    try {
      const resolved = await ctx.credentials.resolve(credentialRef(String(refName).trim()))
      return resolved && typeof resolved.value === 'string' && resolved.value.length > 0
        ? resolved.value
        : null
    } catch {
      return null
    }
  }

  /**
   * Produce (and cache) the readout for one quota source.
   * @param kind - 'deepseek' | 'opencode'.
   * @param force - bypass the cache (manual refresh).
   * @param signal - request cancellation; aborts the upstream fetch.
   */
  async function quotaReadout(kind, force, signal) {
    const cfg = providerConfig(kind)
    const intervalMs = cfg.intervalMin * 60 * 1000
    const now = Date.now()
    const hit = cache.get(kind)
    if (!force && hit !== undefined && now - hit.at < hit.ttlMs) {
      return { ...hit.value }
    }
    // Join an in-flight fetch for the same source instead of duplicating the
    // upstream call (multiple tabs/cards, force overlapping auto-refresh).
    const running = inflight.get(kind)
    if (running !== undefined) return running

    const stamp = { fetchedAt: now, intervalMs }
    const promise = (async () => {
      const key = await resolveCredential(cfg.credential)
      if (key === null) {
        const value = {
          configured: false,
          error: `未配置凭据 ${cfg.credential}（可在 设置 → 额度查询 中修改）`,
          data: null,
          ...stamp,
        }
        cache.set(kind, { at: Date.now(), ttlMs: intervalMs, value })
        return { ...value }
      }

      const controller = new AbortController()
      const abort = () => controller.abort()
      // The caller may pass the IncomingMessage itself: abort the upstream
      // fetch when the browser request goes away.
      let onAborted
      let onClose
      if (signal && typeof signal.once === 'function') {
        onAborted = abort
        signal.once('aborted', onAborted)
        if (signal.socket && typeof signal.socket.once === 'function') {
          onClose = abort
          signal.socket.once('close', onClose)
        }
      }
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
      try {
        const data = kind === 'deepseek'
          ? await fetchDeepSeekBalance(key, controller.signal)
          : await fetchOpencodeUsage(key, controller.signal)
        const value = { configured: true, error: null, data, ...stamp }
        cache.set(kind, { at: Date.now(), ttlMs: intervalMs, value })
        return { ...value }
      } catch (error) {
        const value = {
          configured: true,
          error: messageOf(error),
          data: null,
          ...stamp,
        }
        // A client abort or our own timeout is transient: cache briefly so a
        // page navigation or flaky hop cannot poison the card for the whole
        // interval. Real upstream failures keep the full-interval cache.
        const ttlMs = controller.signal.aborted ? TRANSIENT_ERROR_TTL_MS : intervalMs
        cache.set(kind, { at: Date.now(), ttlMs, value })
        return { ...value }
      } finally {
        clearTimeout(timer)
        if (onAborted !== undefined && typeof signal.removeListener === 'function') {
          signal.removeListener('aborted', onAborted)
          if (onClose !== undefined && signal.socket) signal.socket.removeListener('close', onClose)
        }
      }
    })()
    inflight.set(kind, promise)
    try {
      return await promise
    } finally {
      if (inflight.get(kind) === promise) inflight.delete(kind)
    }
  }

  /**
   * The model selection the current session runs, mirroring api-proxy's
   * precedence: the session's latest logged request header, else the host
   * default model selection. A session the user just switched model on but has
   * not messaged yet resolves through the default tier; the client re-checks
   * on every refresh cycle, so the card converges within one interval.
   */
  function currentSelection(sessionId) {
    if (sessionId) {
      try {
        const session = ctx.sessions.get(sessionId)
        const header = session && typeof session.requestHeader === 'function'
          ? session.requestHeader()
          : undefined
        if (header && isRecord(header.config) && typeof header.config.provider === 'string' && header.config.provider) {
          return {
            provider: header.config.provider,
            model: typeof header.config.model === 'string' ? header.config.model : '',
          }
        }
      } catch {
        // The live session may be mid-teardown; fall through to the default.
      }
    }
    try {
      const selection = ctx.agentDefaultModel.currentSelection()
      if (selection && typeof selection.provider === 'string' && selection.provider) {
        return {
          provider: selection.provider,
          model: typeof selection.model === 'string' ? selection.model : '',
        }
      }
    } catch {
      // No default service; the caller degrades to provider-less mode.
    }
    return null
  }

  /** The full quota snapshot served to the composer card. */
  async function quotaSnapshot(sessionId, requestedProvider, force, signal) {
    const selection = currentSelection(sessionId)
    const provider = (requestedProvider && String(requestedProvider)) || (selection ? selection.provider : '')
    const kind = classifyProvider(provider)
    const base = {
      sessionId: sessionId || '',
      provider,
      model: selection ? selection.model : '',
      kind,
    }
    if (kind === 'unsupported') {
      return {
        ...base,
        configured: false,
        error: '当前提供方不支持额度查询',
        data: null,
        fetchedAt: Date.now(),
        intervalMs: DEFAULT_INTERVAL_MIN * 60 * 1000,
      }
    }
    const readout = await quotaReadout(kind, force === true, signal)
    return { ...base, ...readout }
  }

  // --- Settings snapshot for the Settings page ----------------------------

  async function credentialState(refName) {
    const ref = String(refName || '').trim()
    if (!ref) return { ref, configured: false }
    try {
      const info = await ctx.credentials.describe(credentialRef(ref))
      return {
        ref,
        configured: info.configured === true,
        ...(typeof info.source === 'string' ? { source: info.source } : {}),
      }
    } catch {
      return { ref, configured: false }
    }
  }

  async function settingsSnapshot() {
    const value = settings.get()
    const [deepseek, opencode] = await Promise.all([
      credentialState(providerConfig('deepseek').credential),
      credentialState(providerConfig('opencode').credential),
    ])
    return {
      writable: ctx.settings.writable === true,
      settings: {
        value,
        revision: settingsRevision(),
        applies: 'live',
      },
      credentials: { deepseek, opencode },
    }
  }

  let lastRevision = 0
  function settingsRevision() {
    try {
      const descriptor = ctx.settings.describe().find((row) => row.ns === QUOTA_SETTINGS_NAMESPACE)
      if (descriptor !== undefined) lastRevision = descriptor.revision
    } catch {
      // Revision is advisory; keep the last known value.
    }
    return lastRevision
  }

  // --- HTTP handling --------------------------------------------------------

  function responseJson(res, status, body) {
    const bytes = Buffer.from(JSON.stringify(body))
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Content-Length', String(bytes.length))
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    res.writeHead(status)
    res.end(bytes)
  }

  function requestError(res, status, code, message) {
    responseJson(res, status, { ok: false, error: { code, message } })
  }

  /** Accept only same-origin POSTs so another site cannot rewrite settings. */
  function sameOriginPost(req) {
    const fetchSite = req.headers['sec-fetch-site']
    if (fetchSite === 'cross-site') return false
    const origin = req.headers.origin
    if (origin === undefined) {
      return fetchSite === 'same-origin' || fetchSite === 'same-site' || fetchSite === 'none'
    }
    const host = req.headers.host
    if (host === undefined) return false
    try {
      const parsed = new URL(origin)
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host === host
    } catch {
      return false
    }
  }

  async function readJson(req, maxBytes = 64 * 1024) {
    const contentType = (req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase()
    if (contentType !== 'application/json') throw new TypeError('Content-Type must be application/json')
    const chunks = []
    let bytes = 0
    for await (const chunk of req) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += part.length
      if (bytes > maxBytes) throw new RangeError(`request body exceeds ${maxBytes} bytes`)
      chunks.push(part)
    }
    if (chunks.length === 0) throw new TypeError('request body is empty')
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }

  async function handleQuota(req, res) {
    const url = new URL(req.url ?? '/', 'http://dsh.local')
    const sessionId = url.searchParams.get('sessionId') ?? ''
    const provider = url.searchParams.get('provider') ?? ''
    const force = url.searchParams.get('force') === '1'
    try {
      responseJson(res, 200, { ok: true, value: await quotaSnapshot(sessionId, provider, force, req) })
    } catch (error) {
      ctx.logger.warn('dsh-quota-cards quota snapshot failed: %s', messageOf(error))
      requestError(res, 500, 'quota-snapshot-failed', messageOf(error))
    }
  }

  async function handleSettings(req, res) {
    if (req.method === 'GET') {
      try {
        responseJson(res, 200, { ok: true, value: await settingsSnapshot() })
      } catch (error) {
        ctx.logger.warn('dsh-quota-cards settings snapshot failed: %s', messageOf(error))
        requestError(res, 500, 'settings-snapshot-failed', messageOf(error))
      }
      return
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST')
      requestError(res, 405, 'method-not-allowed', 'Use GET or POST')
      return
    }
    if (!sameOriginPost(req)) {
      requestError(res, 403, 'origin-rejected', 'The request must originate from this DSH Web application')
      return
    }
    let parsed
    try {
      parsed = await readJson(req)
    } catch (error) {
      requestError(res, error instanceof RangeError ? 413 : 400, 'invalid-request', messageOf(error))
      return
    }
    if (!isRecord(parsed) || parsed.action !== 'save') {
      requestError(res, 400, 'invalid-request', 'unknown action')
      return
    }
    if (ctx.settings.writable !== true) {
      requestError(res, 403, 'settings-read-only', 'The settings provider is read-only')
      return
    }
    if (!isRecord(parsed.value)) {
      requestError(res, 400, 'invalid-request', 'save.value must be an object')
      return
    }
    if (!Number.isSafeInteger(parsed.expectedRevision) || parsed.expectedRevision < 0) {
      requestError(res, 400, 'invalid-request', 'save.expectedRevision must be a non-negative integer')
      return
    }
    try {
      await ctx.settings.replace(QUOTA_SETTINGS_NAMESPACE, parsed.value, parsed.expectedRevision)
      responseJson(res, 200, { ok: true, value: await settingsSnapshot() })
    } catch (error) {
      const conflict = error instanceof SettingsConflictError
      ctx.logger.warn('dsh-quota-cards settings save failed: %s', messageOf(error))
      requestError(
        res,
        conflict ? 409 : 400,
        conflict ? 'settings-conflict' : 'settings-rejected',
        messageOf(error),
      )
    }
  }

  // The web routes are optional: the plugin still loads in profiles without a
  // web server (only the composer card and Settings UI would be unreachable).
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const disposers = [
        webCtx.webServer.register({
          kind: 'exact',
          path: API_ROUTE,
          handler: (req, res) => handleQuota(req, res),
        }),
        webCtx.webServer.register({
          kind: 'exact',
          path: API_SETTINGS_ROUTE,
          handler: (req, res) => handleSettings(req, res),
        }),
      ]
      return () => { for (const dispose of disposers) dispose() }
    }, 'dsh-quota-cards: web routes')
  })
}
