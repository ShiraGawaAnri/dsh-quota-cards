// CDP driver: opens the replica page in headless Edge, waits for the geometry
// probe (which writes element rects into #geom), and prints them.
import { spawn } from 'node:child_process'

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9333
const URL = 'file:///F:/dsh-plugin/dsh-session-archive-del/dsh-quota-cards/test-harness/ui-replica-geom.html'

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${process.env.TEMP}\\qc-cdp-profile`, 'about:blank',
], { stdio: 'ignore' })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function jsonGet(path) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`)
  return res.json()
}

async function main() {
  // wait for the debugger endpoint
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

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: URL })
  await sleep(2500)
  const result = await send('Runtime.evaluate', {
    expression: `document.getElementById('geom') ? document.getElementById('geom').textContent : 'NO-GEOM'`,
    returnByValue: true,
  })
  console.log(result.result && result.result.result ? result.result.result.value : JSON.stringify(result))
  ws.close()
  edge.kill()
}

main().catch((error) => { console.error(error); edge.kill(); process.exit(1) })
