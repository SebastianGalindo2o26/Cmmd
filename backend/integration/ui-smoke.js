import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';

// Navegador real, datos exclusivos de la integración. No instala dependencias.
export async function runUiSmoke({ app, token, user }) {
  const browserPath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const web = express();
  web.use('/admin', express.static(fileURLToPath(new URL('../../admin-panel/dist', import.meta.url))));
  web.use('/tablet', express.static(fileURLToPath(new URL('../../tablet-app/dist', import.meta.url))));
  web.use(app);
  const server = createServer(web);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profile = await mkdtemp(join(tmpdir(), 'ccmm-operation-ui-'));
  const browser = spawn(browserPath, ['--headless=new', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let socket;
  let sequence = 0;
  const pending = new Map();
  const exceptions = [];
  const delay = (ms) => new Promise((done) => setTimeout(done, ms));
  function call(method, params = {}) {
    return new Promise((done, fail) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); fail(new Error(`Tiempo agotado: ${method}`)); }, 10000);
      pending.set(id, { done, fail, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result?.value;
  }
  async function until(expression) {
    for (let n = 0; n < 80; n += 1) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await delay(100);
    }
    throw new Error(`No aparecio: ${expression}`);
  }
  const click = (label) => evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(label)})?.click()`);
  try {
    let port;
    for (let n = 0; n < 100; n += 1) {
      try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
      catch { await delay(100); }
    }
    if (!port) throw new Error('Chrome no inicio; configura CHROME_PATH');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
      const handler = pending.get(message.id);
      if (!handler) return;
      clearTimeout(handler.timer); pending.delete(message.id);
      if (message.error) handler.fail(new Error(message.error.message));
      else handler.done(message.result);
    });
    await call('Runtime.enable'); await call('Page.enable');
    await call('Page.navigate', { url: `${origin}/admin/` });
    await until(`location.pathname === '/admin/' && document.querySelector('.admin-nav')`);
    await evaluate(`localStorage.setItem('pos_auth_token', ${JSON.stringify(token)}); localStorage.setItem('pos_auth_user', ${JSON.stringify(JSON.stringify(user))})`);
    await call('Page.reload');
    await until(`document.querySelector('.admin-nav') && !document.querySelector('.admin-login-dialog')`);
    await click('Operación diaria');
    await until(`document.querySelector('.operation-order')`);
    await evaluate(`document.querySelector('.operation-order').click()`);
    await until(`document.querySelector('.operation-buttons')`);
    await click('Cancelar cuenta');
    await until(`document.querySelector('.operation-dialog')`);
    assert.equal(await evaluate(`document.querySelector('.operation-dialog button.primary').disabled`), true);
    await click('Volver');
    await click('Tickets de cocina'); await until(`document.querySelector('.operation-line')`);
    await click('Caja por turno'); await until(`document.body.textContent.includes('Cierres anteriores')`);
    await click('Historial de acciones'); await until(`document.querySelector('.operation-line pre')`);
    await click('Usuarios'); await until(`document.querySelector('.user-form input[type=password]')`);
    assert.equal(await evaluate(`document.querySelector('.user-form input[type=password]').required`), true);
    await click('Extras por plato'); await until(`document.querySelector('.extras-product-picker option[value]:not([value=""])')`);
    await evaluate(`const select = document.querySelector('.extras-product-picker select'); select.value = select.options[1].value; select.dispatchEvent(new Event('change', {bubbles:true}))`);
    await until(`document.querySelector('.modifier-admin-form')`);
    assert.equal(await evaluate(`document.querySelectorAll('img, input[type=file]').length`), 0);
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    assert.equal(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), true, 'Panel excede el ancho movil');
    await call('Page.navigate', { url: `${origin}/tablet/` });
    await until(`document.querySelector('.table-button.ocupada')`);
    await evaluate(`document.querySelector('.table-button.ocupada').click()`);
    await until(`document.querySelector('.charge-button:not(:disabled)')`);
    await evaluate(`document.querySelector('.charge-button').click()`);
    await until(`document.querySelector('.payment-form')`);
    await click('Revisar pago'); await until(`document.querySelector('.payment-confirmation')`);
    assert.equal(await evaluate(`document.querySelector('.payment-confirmation').textContent.includes('liberará la mesa')`), true);
    await click('Volver y revisar'); await until(`document.querySelector('.money-input')`);
    await click('Cancelar');
    assert.equal(await evaluate(`document.querySelectorAll('img').length`), 0);
    assert.equal(await evaluate(`document.documentElement.scrollWidth <= window.innerWidth`), true, 'Tablet excede el ancho movil');
    assert.deepEqual(exceptions, []);
    console.log('UI: Chrome real verifico panel, motivo obligatorio, usuarios, extras, revision de pago y ancho de 390px sin excepciones.');
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      await call('Browser.close').catch(() => {});
      socket.close();
    }
    browser.kill();
    await new Promise((done) => server.close(done));
    // Solo el perfil temporal creado arriba; nunca un perfil del usuario.
    if (resolve(profile).startsWith(resolve(join(tmpdir(), 'ccmm-operation-ui-')))) {
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    }
  }
}
