'use strict';
/* Phần dùng chung của test-keyboard.js và test-video.js: chạy public/ thật trong
 * Edge/Chrome headless, nối vào server GIẢ -> không điều khiển gì trên máy này. */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const BROWSERS = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(50);
  }
  throw new Error(`quá thời gian chờ: ${what}`);
}

/** Server giả: phục vụ public/ và ghi lại các gói phím client gửi lên. */
async function startFakeServer(received) {
  const info = { t: 'info', screen: { w: 1920, h: 1080 }, codec: 'jpeg', encoder: null, capture: { fps: 15, width: 1280, quality: 8 }, touch: false };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/info') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(info));
      return;
    }
    const file = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : path.basename(pathname));
    if (!fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
  });
  const wss = new WebSocket.Server({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify(info));
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (['kd', 'ku', 'ed', 'k', 'txt'].includes(m.t)) received.push(m);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, wss, url: `http://127.0.0.1:${server.address().port}/` };
}

async function openPage(url, profile) {
  const exe = BROWSERS.find((b) => b && fs.existsSync(b));
  if (!exe) throw new Error('không tìm thấy Edge/Chrome, hãy đặt biến BROWSER');
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', url], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const port = await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n')[0], 'trình duyệt mở');
  const page = await until(async () => {
    const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
    return list.find((t) => t.type === 'page' && t.url === url);
  }, 'trang WebGate');
  const cdp = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { cdp.on('open', r); cdp.on('error', j); });
  let id = 0;
  const waiting = new Map();
  cdp.on('message', (d) => {
    const m = JSON.parse(d.toString());
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error.message));
    else w.resolve(m.result);
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    cdp.send(JSON.stringify({ id, method, params }));
  });
  return { proc, cdp, call };
}

module.exports = { sleep, until, startFakeServer, openPage };
