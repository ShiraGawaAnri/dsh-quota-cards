// Verify the composer quota card (conversation.input.left) on the live chat
// page: presence, geometry, and whether it overlaps neighboring composer chrome.
import { spawn } from 'node:child_process'

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9335
const APP = 'http://127.0.0.1:3080'

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${process.env.TEMP}\\qc-card-profile`, 'about:blank',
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

  const report = await evaluate(`(() => {
    const card = document.querySelector('.qc-card');
    if (!card) return { found: false };
    const r = (el) => { const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
    // neighbors: same tool row (closest siblings containing chrome)
    const row = card.closest('div') && card.closest('div').parentElement;
    const siblings = row ? [...row.children].map((el) => ({ cls: String(el.className).slice(0, 30), ...r(el) })) : [];
    const overlaps = [];
    for (const s of siblings) {
      if (s.cls.includes('qc-card')) continue;
      const b = card.getBoundingClientRect();
      const sb = { left: s.x, right: s.x + s.w, top: s.y, bottom: s.y + s.h };
      const ix = Math.min(b.right, sb.right) - Math.max(b.left, sb.left);
      const iy = Math.min(b.bottom, sb.bottom) - Math.max(b.top, sb.top);
      if (ix > 1 && iy > 1) overlaps.push(s.cls);
    }
    return { found: true, card: r(card), text: card.textContent.trim().slice(0, 60), siblings, overlaps };
  })()`)
  console.log(JSON.stringify(report))
  ws.close()
  edge.kill()
}

main().catch((error) => { console.error(error); edge.kill(); process.exit(1) })
