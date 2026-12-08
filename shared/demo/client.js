import { createDemoStore, DEMO_STATE_KEY } from './store.js';
import './demo.css';

export const isDemo = import.meta.env?.VITE_DEMO === 'true';
export const sessionKey = (key) => isDemo ? `ccmm_demo_${key}` : key;
const listeners = new Set();
let channel;
let store;

function dispatch(event, payload) {
  for (const listener of listeners) listener(event, payload);
}
function getStore() {
  if (store) return store;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('ccmm-demo-events-v1');
    channel.onmessage = ({ data }) => dispatch(data.event, data.payload);
  } else {
    window.addEventListener('storage', ({ key }) => {
      if (key === DEMO_STATE_KEY) dispatch('operacion_actualizada', { orden_ids: store.snapshot().orders.map((order) => order.id) });
    });
  }
  store = createDemoStore({ storage: localStorage, emit(event, payload) {
    channel?.postMessage({ event, payload });
    queueMicrotask(() => dispatch(event, payload));
  } });
  return store;
}

export async function demoApi(path, options = {}) {
  // Serializa las escrituras entre pestañas cuando el navegador ofrece Web Locks.
  const execute = () => getStore().request(path, options);
  if (navigator.locks?.request) return navigator.locks.request('ccmm-demo-state', execute);
  return execute();
}

export function createDemoSocket() {
  getStore();
  const handlers = new Map();
  let closed = false;
  const receive = (event, payload) => handlers.get(event)?.forEach((handler) => handler(payload));
  listeners.add(receive);
  const socket = {
    on(event, handler) { if (!handlers.has(event)) handlers.set(event, new Set()); handlers.get(event).add(handler); return socket; },
    close() { closed = true; listeners.delete(receive); handlers.clear(); },
  };
  queueMicrotask(() => { if (!closed) { receive('connect'); receive('conexion_lista', {}); } });
  return socket;
}

export function installDemoUi() {
  if (!isDemo || document.querySelector('.demo-nav')) return;
  let resetting = false;
  const state = getStore().snapshot();
  if (!localStorage.getItem(sessionKey('pos_auth_token'))) {
    localStorage.setItem(sessionKey('pos_auth_token'), 'demo-local-session');
    localStorage.setItem(sessionKey('pos_auth_user'), JSON.stringify(state.users[0]));
  }
  const nav = document.createElement('nav');
  nav.className = 'demo-nav';
  nav.setAttribute('aria-label', 'Demostración del restaurante');
  nav.innerHTML = '<a class="demo-brand" href="/">POS <strong>DEMO</strong></a><span class="demo-caption">Datos ficticios · Sin cobros reales</span><div class="demo-links"><a href="/tablet/">Tablet</a><a href="/kds/">Cocina</a><a href="/admin/">Administración</a><button type="button" class="demo-reset">Reiniciar demo</button></div>';
  for (const link of nav.querySelectorAll('a')) {
    if (link.getAttribute('href') === location.pathname) link.setAttribute('aria-current', 'page');
  }
  nav.querySelector('button').addEventListener('click', async () => {
    if (!window.confirm('¿Restaurar los datos de ejemplo? Se borrarán los cambios de esta demo en este navegador.')) return;
    resetting = true;
    const reset = () => getStore().reset();
    if (navigator.locks?.request) await navigator.locks.request('ccmm-demo-state', reset); else reset();
    localStorage.removeItem(sessionKey('pos_auth_token'));
    localStorage.removeItem(sessionKey('pos_auth_user'));
    location.href = '/';
  });
  listeners.add((event) => { if (event === 'demo_reiniciada' && !resetting) location.reload(); });
  document.body.prepend(nav);
}
