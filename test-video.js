'use strict';
/*
 * Kiểm thử video H.264 (cần ffmpeg, đặt FFMPEG=đường\dẫn nếu không có trong PATH).
 *  1. ddagrab chết liên tục -> tự về gdigrab, vẫn ra hình
 *  2. màn hình đứng yên vẫn phát đều nhịp (thiếu nhịp thì người xem thấy thao tác bị trễ)
 *  3. khung hình đúng tỉ lệ màn hình ở mọi độ rộng (không thêm khoảng đen)
 */
const { spawnSync } = require('child_process');
const { H264Capture } = require('./lib/h264');
const { screen } = require('./lib/input');
const { sleep, until } = require('./test-util');

let failed = 0;
function report(ok, name, detail = '') {
  if (!ok) failed++;
  console.log(ok ? 'OK  ' : 'LỖI ', name, detail);
}

async function testFallback() {
  const cap = new H264Capture({ fps: 15, width: 640 });
  const sources = [];
  cap.on('source', (s) => sources.push(s));
  cap.on('warn', () => {});
  cap.on('failed', (why) => sources.push(`failed: ${why}`));
  const realArgs = cap.args.bind(cap);
  cap.args = () => (cap.source === 'ddagrab' ? ['-tham-so-sai'] : realArgs());
  let frames = 0;
  cap.on('frame', () => frames++);
  await cap.start();
  if (cap.source !== 'ddagrab') {
    cap.stop();
    console.log('BỎ QUA máy này không quay được bằng ddagrab');
    return;
  }
  try {
    await until(() => cap.source === 'gdigrab' && frames > 3, 'chuyển về gdigrab');
  } catch { /* báo ở dưới */ }
  cap.stop();
  report(frames > 3 && sources.join() === 'ddagrab,gdigrab', 'ddagrab hỏng -> về gdigrab', `(${sources.join(' -> ')}, ${frames} khung)`);
}

async function testSteady() {
  const fps = 30;
  const cap = new H264Capture({ fps, width: 1280 });
  cap.on('warn', () => {});
  const at = [];
  cap.on('frame', () => at.push(Date.now()));
  await cap.start();
  await until(() => at.length > fps, 'ra khung hình');
  const from = at.length;
  await sleep(5000);
  cap.stop();
  const got = at.slice(from);
  const gap = Math.max(...got.map((t, i) => (i ? t - got[i - 1] : 0)));
  report(got.length > fps * 5 * 0.7 && gap < 300, 'phát đều nhịp', `(${(got.length / 5).toFixed(1)}/${fps} fps, hở lớn nhất ${gap} ms, ${cap.source})`);
}

async function testSize() {
  const cap = new H264Capture({ fps: 30 });
  cap.on('warn', () => {});
  await cap.start();
  cap.stop();
  const s = screen();
  for (const width of [854, 1280, 1600, 1920]) {
    cap.width = width;
    const args = cap.args().map((a) => (a === 'error' ? 'info' : a));
    args.splice(args.indexOf('-flush_packets'), 0, '-frames:v', '1');
    const r = spawnSync(process.env.FFMPEG || 'ffmpeg', args, { timeout: 8000, windowsHide: true });
    const [, w, h] = /Video: h264.*? (\d{3,5})x(\d{3,5})/.exec(String(r.stderr)) || [];
    report(Math.abs(w - Math.min(width, s.w)) <= 2 && Math.abs(h - (w * s.h) / s.w) <= 2, `rộng ${width}: đúng tỉ lệ màn hình`, `(${w}x${h}, ${cap.source})`);
  }
}

(async () => {
  const results = await Promise.allSettled([testFallback(), testSteady(), testSize()]);
  for (const r of results) if (r.status === 'rejected') report(false, r.reason.message);
  console.log(failed ? `${failed} LỖI` : 'TẤT CẢ OK');
  process.exit(failed ? 1 : 0);
})();
