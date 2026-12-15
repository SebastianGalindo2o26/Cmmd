import './demo.css';
import { createDemoPoller } from './polling.js';

export const isDemo = import.meta.env?.VITE_DEMO === 'true';
export const sessionKey = (key) => isDemo ? `ccmm_demo_${key}` : key;
const listeners = new Set();
let revision = 0;
let generation = null;
let connected = false;
let resetting = false;
let polling;
const pendingWrites = new Map();
const demoUser = { id: 1, usuario: 'admin_demo', nombre: 'Administrador Demo', rol: 'admin', activo: true };
const operationId = () => globalThis.crypto?.randomUUID?.() ?? `demo-${Date.now()}-${Math.random().toString(36).slice(2)}`;
function selectedUserId() {
  let user;
  try { user = JSON.parse(localStorage.getItem(sessionKey('pos_auth_user')) ?? 'null'); } catch { /* Perfil sin sesión. */ }
  const id = Number(user?.id ?? localStorage.getItem(sessionKey('pos_usuario_id')));
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function dispatch(event, payload) { for (const listener of listeners) listener(event, payload); }
function connection(ok, error) {
  const changed = connected !== ok;
  connected = ok;
  const caption = document.querySelector('.demo-caption');
  if (caption) caption.textContent = ok ? 'Demo compartida · Sin cobros reales' : error?.code === 'demo_database_missing' ? 'Falta conectar la base de datos de prueba' : 'Sin conexión · Reintentando';
  if (changed) dispatch(ok ? 'connect' : 'disconnect');
}
function receive(payload) {
  const restored = generation && generation !== payload.generation;
  if (!restored && payload.revision < revision) return;
  const changed = payload.revision > revision;
  revision = payload.revision; generation = payload.generation;
  connection(true);
  if (restored && !resetting) { location.reload(); return; }
  if (changed) {
    for (const { event, payload: data } of payload.events ?? []) dispatch(event, data);
    dispatch('demo_actualizada', {});
    window.dispatchEvent(new Event('ccmm-demo-updated'));
  }
}
async function send(data) {
  let response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    response = await fetch('/api/demo', {
      method: data ? 'POST' : 'GET', cache: 'no-store', signal: controller.signal,
      ...(data ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {}),
    });
  } catch {
    const error = Object.assign(new Error('Sin conexión con la demo compartida. Revisa Internet y vuelve a intentar.'), { status: 503 });
    connection(false, error); throw error;
  } finally { clearTimeout(timeout); }
  let payload;
  try { payload = await response.json(); } catch {
    const error = Object.assign(new Error('La función de demo compartida no está disponible. Revisa el despliegue de Vercel.'), { status: 503 });
    connection(false, error); throw error;
  }
  if (!response.ok) {
    const error = Object.assign(new Error(payload.error ?? 'No se pudo completar la operación.'), { status: response.status, code: payload.code });
    if (error.status >= 500) connection(false, error);
    throw error;
  }
  receive(payload);
  return payload.result;
}
function poll() {
  polling ??= send().finally(() => { polling = null; });
  return polling;
}

export async function demoApi(path, options = {}) {
  const method = options.method ?? 'GET';
  const body = options.body ? JSON.parse(options.body) : undefined;
  if (method !== 'GET' && !generation) await poll();
  const userId = selectedUserId();
  const fingerprint = JSON.stringify([userId, method, path, body]);
  const idempotencyKey = method === 'GET' ? undefined : pendingWrites.get(fingerprint) ?? options.headers?.['Idempotency-Key'] ?? operationId();
  if (idempotencyKey) pendingWrites.set(fingerprint, idempotencyKey);
  const data = { path, method, body, usuario_id: userId, generation, idempotencyKey };
  try {
    let result;
    try { result = await send(data); }
    catch (error) {
      if (!idempotencyKey || error.status !== 503) throw error;
      // Repetir con la misma clave no duplica una operación ya guardada.
      result = await send(data);
    }
    pendingWrites.delete(fingerprint);
    return result;
  } catch (error) {
    if (error.status < 500) pendingWrites.delete(fingerprint);
    throw error;
  }
}

export function createDemoSocket({ userId } = {}) {
  const handlers = new Map();
  let closed = false;
  const receiveEvent = (event, payload) => {
    if (['notificacion_cocina', 'notificacion_leida'].includes(event) && Number(payload?.usuario_id) !== Number(userId ?? selectedUserId())) return;
    handlers.get(event)?.forEach((handler) => handler(payload));
  };
  listeners.add(receiveEvent);
  const socket = {
    on(event, handler) { if (!handlers.has(event)) handlers.set(event, new Set()); handlers.get(event).add(handler); return socket; },
    close() { closed = true; listeners.delete(receiveEvent); handlers.clear(); },
  };
  queueMicrotask(() => { if (!closed && connected) { receiveEvent('connect'); receiveEvent('conexion_lista', {}); } });
  return socket;
}

export function installDemoUi() {
  if (!isDemo || document.querySelector('.demo-nav')) return;
  if (!localStorage.getItem(sessionKey('pos_auth_token'))) {
    localStorage.setItem(sessionKey('pos_auth_token'), 'demo-shared-session');
    localStorage.setItem(sessionKey('pos_auth_user'), JSON.stringify(demoUser));
  }
  const nav = document.createElement('nav');
  nav.className = 'demo-nav'; nav.setAttribute('aria-label', 'Demostración del restaurante');
  nav.innerHTML = '<a class="demo-brand" href="/">POS <strong>DEMO</strong></a><span class="demo-caption" aria-live="polite">Conectando demo compartida…</span><div class="demo-links"><a href="/tablet/">Tablet</a><a href="/kds/">Cocina</a><a href="/admin/">Administración</a><button type="button" class="demo-reset">Reiniciar demo</button></div>';
  for (const link of nav.querySelectorAll('a')) if (link.getAttribute('href') === location.pathname) link.setAttribute('aria-current', 'page');
  nav.querySelector('button').addEventListener('click', async () => {
    if (!window.confirm('¿Restaurar los datos de ejemplo? Se reiniciará la demo para TODOS los dispositivos conectados.')) return;
    const button = nav.querySelector('button'); button.disabled = true;
    try {
      await poll();
      resetting = true;
      await send({ reset: true, generation, idempotencyKey: operationId() });
      location.href = '/';
    } catch (error) { resetting = false; button.disabled = false; window.alert(error.message); }
  });
  document.body.prepend(nav);
  const scheduler = createDemoPoller({
    poll: async () => { await poll(); return revision; },
    isActive: () => document.visibilityState === 'visible' && navigator.onLine,
    continuous: /^\/(tablet|kds|admin)(\/|$)/.test(location.pathname),
  });
  const update = () => { scheduler.refresh(); };
  document.addEventListener('visibilitychange', update);
  window.addEventListener('focus', update);
  window.addEventListener('online', update);
  window.addEventListener('pageshow', update);
  window.addEventListener('offline', () => { connection(false); update(); });
  update();
}
