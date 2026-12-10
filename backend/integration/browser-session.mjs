import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';

const delay = (ms) => new Promise((done) => setTimeout(done, ms));
export async function launchBrowser() {
  const profile = await mkdtemp(join(tmpdir(), 'ccmm-kitchen-notifications-'));
  const browser = spawn(process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { windowsHide: true, stdio: 'ignore' });
  const pending = new Map(); const exceptions = [];
  let socket; let sequence = 0;
  function call(method, params = {}) {
    return new Promise((done, fail) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); fail(new Error(`Tiempo agotado: ${method}`)); }, 12000);
      pending.set(id, { done, fail, timer }); socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result?.value;
  }
  async function until(expression) {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await delay(100);
    }
    throw new Error(`No apareció: ${expression}`);
  }
  async function close() {
    if (socket?.readyState === WebSocket.OPEN) { await call('Browser.close').catch(() => {}); socket.close(); }
    browser.kill();
    const target = resolve(profile);
    if (!target.startsWith(resolve(tmpdir()) + '\\') && !target.startsWith(resolve(tmpdir()) + '/')) throw new Error('Perfil temporal fuera de la carpeta esperada');
    if (!target.includes('ccmm-kitchen-notifications-')) throw new Error('Perfil temporal inesperado');
    await rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
      catch { await delay(100); }
    }
    if (!port) throw new Error('Chrome no inició');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
      const handler = pending.get(message.id); if (!handler) return;
      clearTimeout(handler.timer); pending.delete(message.id);
      if (message.error) handler.fail(new Error(message.error.message)); else handler.done(message.result);
    });
    await call('Runtime.enable'); await call('Page.enable');
    return { call, evaluate, until, close, exceptions,
      click: (label) => evaluate(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === ${JSON.stringify(label)})?.click()`),
      async navigate(url) { await call('Page.navigate', { url }); },
    };
  } catch (error) { await close(); throw error; }
}
