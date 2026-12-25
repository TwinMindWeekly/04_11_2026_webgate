'use strict';
/*
 * Kiểm thử bàn phím thật khi máy đang xem có bật bộ gõ tiếng Việt (UniKey, EVKey…).
 *
 * Bộ gõ sửa chữ bằng cách bơm Backspace rồi bơm ký tự Unicode (VK_PACKET), nên
 * KeyboardEvent tới trang có `code` rỗng. Test chạy public/ thật trong Edge/Chrome
 * headless, nối vào server GIẢ chỉ ghi lại gói tin -> không gõ phím nào vào máy này.
 *
 * Chạy: node test-keyboard.js   (đặt BROWSER=đường\dẫn\chrome.exe nếu cần)
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sleep, until, startFakeServer, openPage } = require('./test-util');

(async () => {
  const received = [];
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'webgate-kbd-'));
  const fake = await startFakeServer(received);
  let page = null;
  let failed = 0;
  try {
    page = await openPage(fake.url, profile);
    const { call } = page;
    const evaluate = (expression) => call('Runtime.evaluate', { expression, returnByValue: true }).then((r) => r.result.value);
    await until(() => evaluate("!document.querySelector('#app').hidden && document.querySelector('#stat').textContent !== 'đang kết nối…'"), 'client nối WebSocket');
    await evaluate("(() => { const b = document.querySelector('#cfgPhys'); if (!b.checked) b.click(); document.activeElement?.blur(); })()");

    const key = (type, p) => call('Input.dispatchKeyEvent', { type, ...p });
    /** phím vật lý: có scan code nên `code` đầy đủ */
    const phys = async (ch, modifiers = 0) => {
      const p = { code: `Key${ch.toUpperCase()}`, key: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0), modifiers };
      await key('keyDown', modifiers ? p : { ...p, text: ch });
      await key('keyUp', p);
    };
    /** ký tự Unicode do bộ gõ bơm (VK_PACKET); keyName = giá trị e.key trình duyệt báo */
    const packet = async (ch, keyName = ch) => {
      const p = { code: '', key: keyName, windowsVirtualKeyCode: 231 };
      await key('rawKeyDown', p);
      await key('char', { ...p, key: ch, text: ch });
      await key('keyUp', p);
    };
    /** Backspace do bộ gõ bơm; có bản không kèm scan code -> `code` rỗng */
    const backspace = async (code) => {
      const p = { code, key: 'Backspace', windowsVirtualKeyCode: 8 };
      await key('rawKeyDown', p);
      await key('keyUp', p);
    };

    const tap = (vk) => [{ t: 'kd', vk, ext: false }, { t: 'ku', vk, ext: false }];
    const ins = (s) => [{ t: 'ed', del: 0, ins: s }];

    const check = async (name, act, expected) => {
      received.length = 0;
      await act();
      await sleep(150);
      try {
        assert.deepStrictEqual(received, expected);
        console.log('OK  ', name);
      } catch {
        failed++;
        console.log('LỖI ', name, '\n  mong đợi:', JSON.stringify(expected), '\n  nhận được:', JSON.stringify(received));
      }
    };

    await check('phím thường vẫn gửi theo phím vật lý', () => phys('a'), tap(65));
    await check('Ctrl+C không bị biến thành chữ', () => phys('c', 2), tap(67));
    await check('aa -> â (Backspace có code)', async () => { await phys('a'); await backspace('Backspace'); await packet('â'); },
      [...tap(65), ...tap(8), ...ins('â')]);
    await check('aa -> â (Backspace không có code)', async () => { await phys('a'); await backspace(''); await packet('â'); },
      [...tap(65), ...tap(8), ...ins('â')]);
    await check('ký tự chỉ có ở keypress (key = Unidentified)', () => packet('ệ', 'Unidentified'), ins('ệ'));
    await check('nhiều ký tự liên tiếp giữ đúng thứ tự', async () => { for (const c of 'ếng') await packet(c); },
      [...ins('ế'), ...ins('n'), ...ins('g')]);
    const down = (code, keyName, vk, modifiers) => key('rawKeyDown', { code, key: keyName, windowsVirtualKeyCode: vk, modifiers });
    const up = (code, keyName, vk, modifiers = 0) => key('keyUp', { code, key: keyName, windowsVirtualKeyCode: vk, modifiers });
    const ev = (t, vk) => ({ t, vk, ext: false });
    const winD = async () => {
      await down('MetaLeft', 'Meta', 91, 4);
      await down('KeyD', 'd', 68, 4);
      await up('KeyD', 'd', 68, 4);
      await up('MetaLeft', 'Meta', 91);
    };

    await check('Ctrl+Shift (đổi V/E của UniKey) gửi đủ nhấn và nhả', async () => {
      await down('ControlLeft', 'Control', 17, 2);
      await down('ShiftLeft', 'Shift', 16, 10);
      await up('ShiftLeft', 'Shift', 16, 2);
      await up('ControlLeft', 'Control', 17);
    }, [ev('kd', 17), ev('kd', 16), ev('ku', 16), ev('ku', 17)]);
    const winDSent = [ev('kd', 91), ev('kd', 68), ev('ku', 68), ev('ku', 91)];
    await check('chưa khoá phím: Win+D vẫn gửi sang máy đích', winD, winDSent);
    await check('không gửi khi đang gõ vào ô nhập của trang', async () => {
      await evaluate("(() => { const i = document.createElement('input'); i.id = 'tmpIn'; document.body.append(i); i.focus(); })()");
      await packet('â');
      await evaluate("document.querySelector('#tmpIn').remove()");
    }, []);

    // toàn màn hình + khoá phím: hệ điều hành nhường phím Win cho trang -> gửi sang máy đích
    await evaluate("Object.defineProperty(navigator, 'keyboard', { value: { lock: async () => {}, unlock() {} } })");
    await call('Runtime.evaluate', { expression: "document.querySelector('#btnFull').click()", userGesture: true });
    await until(() => evaluate("document.querySelector('#kbOn').textContent.includes('đã khoá phím')"), 'khoá phím khi toàn màn hình', 5000);
    await check('đã khoá phím: Win+D gửi sang máy đích', winD, winDSent);

    const tab = async () => { await down('Tab', 'Tab', 9, 0); await up('Tab', 'Tab', 9); };
    await check('Tab gửi sang máy đích', tab, tap(9));
    await check('đã khoá phím: Alt+Tab gửi sang máy đích', async () => {
      await down('AltLeft', 'Alt', 18, 1);
      await down('Tab', 'Tab', 9, 1);
      await up('Tab', 'Tab', 9, 1);
      await up('AltLeft', 'Alt', 18);
    }, [ev('kd', 18), ev('kd', 9), ev('ku', 9), ev('ku', 18)]);

    // vừa đổi cài đặt xong, bấm lại vào màn hình -> phím phải đi sang máy đích
    await evaluate("(() => { document.querySelector('#btnCfg').click(); document.querySelector('#cfgPreset').focus(); })()");
    const focused = await evaluate('document.activeElement.id');
    const at = await evaluate("(() => { const r = document.querySelector('#screen').getBoundingClientRect(); return { x: r.x + 20, y: r.y + 20 }; })()");
    for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    console.log('     (ô đang chọn trước/sau khi bấm màn hình:', focused, '->', await evaluate("document.activeElement.id || document.activeElement.tagName"), ')');
    await check('Tab sau khi chỉnh Cài đặt rồi bấm vào màn hình', tab, tap(9));

    // bàn phím điện thoại đang mở: chạm màn hình không được làm mất focus (bàn phím sẽ đóng)
    await evaluate("document.querySelector('#ime').focus()");
    for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    const keep = await evaluate('document.activeElement.id');
    if (keep !== 'ime') failed++;
    console.log(keep === 'ime' ? 'OK  ' : 'LỖI ', 'chạm màn hình không đóng bàn phím điện thoại');
  } catch (err) {
    failed++;
    console.error('LỖI', err);
  } finally {
    if (page) {
      await Promise.race([page.call('Browser.close').catch(() => {}), sleep(3000)]);
      page.cdp.terminate();
      page.proc.kill();
    }
    for (const c of fake.wss.clients) c.terminate();
    fake.server.close();
    await sleep(500);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* trình duyệt còn giữ file tạm */ }
  }
  console.log(failed ? `${failed} LỖI` : 'TẤT CẢ OK');
  process.exit(failed ? 1 : 0);
})();
