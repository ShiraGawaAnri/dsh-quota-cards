// Live inspection of the REAL settings page: opens the running DSH GUI in
// headless Edge, opens Settings → 额度查询, and computes pairwise overlaps
// among every .qc-* element (and against the shell's options container).
import { spawn } from 'node:child_process'

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9334
const APP = 'http://127.0.0.1:3080'

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${process.env.TEMP}\\qc-live-profile`, 'about:blank',
], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function jsonGet(path) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`)
  return res.json()
}

async function main() {
  let targets
  for (let i = 0; i < 40; i++) {
    try { targets = await jsonGet('/json'); break } catch { await sleep(250) }
  }
  if (!targets) { console.error('CDP endpoint never came up'); process.exit(1) }
  const page = targets.find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
  }
  const send = (method, params = {}) => new Promise((resolve) => {
    const msgId = ++id
    pending.set(msgId, resolve)
    ws.send(JSON.stringify({ id: msgId, method, params }))
  })
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return r.result && r.result.result ? r.result.result.value : undefined
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: APP })
  console.log('navigated, waiting for app boot...')
  await sleep(9000)

  // click the settings trigger
  const triggerClicked = await evaluate(`(() => {
    const b = document.querySelector('button[aria-haspopup="dialog"]');
    if (!b) return 'NO-TRIGGER';
    b.click();
    return 'clicked';
  })()`)
  console.log('trigger:', triggerClicked)
  await sleep(1200)

  // click the nav cell labelled 额度查询
  const navClicked = await evaluate(`(() => {
    const cells = [...document.querySelectorAll('button')].filter(b => b.textContent.trim().includes('额度查询'));
    if (cells.length === 0) return 'NO-CELL';
    cells[cells.length - 1].click();
    return 'clicked ' + cells.length;
  })()`)
  console.log('nav:', navClicked)
  await sleep(1200)

  // geometry + overlap analysis
  const report = await evaluate(`(() => {
    const els = [...document.querySelectorAll('.qc-settings *')];
    const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
    const rows = els.map((el) => {
      const r = rect(el);
      const cs = getComputedStyle(el);
      return { tag: el.tagName, cls: String(el.className).slice(0, 46), text: (el.textContent || '').trim().slice(0, 20), ...r, display: cs.display, pos: cs.position, z: cs.zIndex, fs: cs.fontSize, wsn: cs.whiteSpace, ovf: cs.overflow };
    });
    // pairwise overlap: intersection area > 1px and neither contains the other entirely (ignore parent/child nesting)
    const overlaps = [];
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i], b = els[j];
        if (a.contains(b) || b.contains(a)) continue;
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        const ix = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const iy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ix > 1 && iy > 1) {
          const aa = ix * iy;
          const areaA = ra.width * ra.height, areaB = rb.width * rb.height;
          // ignore trivial slivers (<4% of either element)
          if (aa > areaA * 0.04 || aa > areaB * 0.04) {
            overlaps.push({ a: (a.className || a.tagName) + '|' + (a.textContent || '').trim().slice(0, 14), b: (b.className || b.tagName) + '|' + (b.textContent || '').trim().slice(0, 14), ix: Math.round(ix), iy: Math.round(iy) });
          }
        }
      }
    }
    // options container bounds
    const options = document.querySelector('.qc-settings');
    const opts = options ? rect(options.parentElement) : null;
    return { count: els.length, rows, overlaps, options: opts };
  })()`)
  console.log(JSON.stringify(report, null, 1))
  ws.close()
  edge.kill()
}

main().catch((error) => { console.error(error); edge.kill(); process.exit(1) })
