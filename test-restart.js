'use strict';
/*
 * Kiểm thử tắt / mở lại ffmpeg: lúc nào cũng chỉ có một tiến trình, tắt là hết hẳn.
 * Dùng ffmpeg giả nên không quay màn hình. Máy bận thì ffmpeg chết chậm hơn 150ms
 * mà restart() chờ, đó là lúc từng bị sót tiến trình.
 */
const cp = require('child_process');
const { EventEmitter } = require('events');

const DIES_IN = 400;
const live = new Set();
cp.spawn = () => {
  const p = new EventEmitter();
  p.stdout = Object.assign(new EventEmitter(), { destroy() {} });
  p.stderr = new EventEmitter();
  p.die = () => { if (live.delete(p)) p.emit('exit'); };
  p.kill = () => setTimeout(p.die, DIES_IN);
  live.add(p);
  return p;
};

const { ScreenCapture } = require('./lib/capture');
const { H264Capture } = require('./lib/h264');
const { sleep } = require('./test-util');

let failed = 0;
function report(ok, name, detail = '') {
  if (!ok) failed++;
  console.log(ok ? 'OK  ' : 'LỖI ', name, detail);
}

const jpeg = () => new ScreenCapture({ fps: 15 });
function h264() {
  const cap = new H264Capture({ fps: 15 });
  cap.encoder = { name: 'giả', pix: 'yuv420p', args: () => [] };
  cap.source = 'ddagrab';
  return cap;
}

/** Chạy một kịch bản rồi tắt: đang xem phải còn đúng 1 tiến trình, tắt xong phải còn 0. */
async function scenario(name, cap, play) {
  live.clear();
  await cap.start();
  await play(cap);
  await sleep(2500);
  const watching = live.size;
  cap.stop();
  await sleep(1500);
  report(watching === 1 && live.size === 0, name, `(đang xem ${watching}, tắt xong ${live.size})`);
}

(async () => {
  for (const [kind, make] of [['JPEG', jpeg], ['H.264', h264]]) {
    await scenario(`${kind}: đổi chất lượng lúc máy bận`, make(), async (cap) => cap.setConfig({ fps: 10 }));
    await scenario(`${kind}: ffmpeg chết bất ngờ thì mở lại`, make(), async () => [...live][0].die());
    await scenario(`${kind}: có người vào đúng lúc chờ mở lại`, make(), async (cap) => {
      [...live][0].die();
      await cap.start();
    });
  }
  console.log(failed ? `${failed} LỖI` : 'TẤT CẢ OK');
  process.exit(failed ? 1 : 0);
})();
