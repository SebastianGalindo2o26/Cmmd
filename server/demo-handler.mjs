import { randomUUID } from 'node:crypto';
import { createDemoStore, DEMO_STATE_KEY } from '../shared/demo/store.js';

const invalid = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const metadata = ({ revision, generation }) => ({ revision, generation });

async function readBody(req) {
  let raw;
  if (req.body !== undefined) raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  else {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 32768) invalid('La solicitud de demo es demasiado grande.', 413);
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.byteLength(raw ?? '') > 32768) invalid('La solicitud de demo es demasiado grande.', 413);
  let data;
  try { data = JSON.parse(raw || '{}'); } catch { invalid('El cuerpo debe ser JSON válido.'); }
  if (!data || Array.isArray(data) || typeof data !== 'object') invalid('El cuerpo debe ser un objeto JSON.');
  return data;
}

export function createDemoHandler({ repository, getRepository } = {}) {
  return async function demoHandler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const send = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST'); send(405, { error: 'Usa GET o POST.' }); return;
    }
    try {
      const data = req.method === 'POST' ? await readBody(req) : null;
      if (data?.reset !== undefined && typeof data.reset !== 'boolean') invalid('reset debe ser booleano.');
      const method = data?.method ?? 'GET';
      if (data && !data.reset) {
        if (typeof data.path !== 'string' || !/^\/(auth|mesas|ordenes|categorias|productos|modificadores|usuarios|reportes|operacion|notificaciones)(\/|\?|$)/.test(data.path)) invalid('Ruta de demo inválida.');
        if (data.usuario_id !== undefined && (!Number.isSafeInteger(data.usuario_id) || data.usuario_id <= 0)) invalid('usuario_id debe ser un entero positivo.');
        if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) invalid('Método de demo inválido.');
        if (data.body !== undefined && (!data.body || Array.isArray(data.body) || typeof data.body !== 'object')) invalid('body debe ser un objeto JSON.');
      }
      const writes = Boolean(data?.reset) || method !== 'GET';
      if (writes && (typeof data.generation !== 'string' || typeof data.idempotencyKey !== 'string' || !data.idempotencyKey.trim() || data.idempotencyKey.length > 150)) invalid('La operación requiere generation e idempotencyKey.');
      const repo = repository ?? getRepository();
      if (!data && repo.readMetadata) { send(200, await repo.readMetadata()); return; }
      const response = await repo.transaction((envelope) => {
        if (!data) return { result: metadata(envelope), changed: false };
        if (writes && data.generation !== envelope.generation) invalid('La demo fue reiniciada desde otro dispositivo. Recarga para continuar.', 409);
        const events = [];
        let stateChanged = false;
        const store = createDemoStore({ storage: {
          getItem: (key) => key === DEMO_STATE_KEY ? JSON.stringify(envelope.state) : null,
          setItem: (key, value) => { if (key === DEMO_STATE_KEY) { envelope.state = JSON.parse(value); stateChanged = true; } },
        }, emit: (event, payload) => events.push({ event, payload }) });
        let result;
        if (data.reset) { store.reset(); envelope.generation = randomUUID(); result = null; }
        else result = store.request(data.path, { method, actorId: data.usuario_id, ...(data.body ? { body: JSON.stringify(data.body) } : {}), headers: data.idempotencyKey ? { 'Idempotency-Key': data.idempotencyKey } : {} });
        if (stateChanged) envelope.revision += 1;
        if (Buffer.byteLength(JSON.stringify(envelope)) > 2 * 1024 * 1024) invalid('La demo está llena. Reinicia los datos de ejemplo.', 409);
        return { result: { result, ...metadata(envelope), events }, changed: stateChanged };
      });
      send(200, response);
    } catch (error) {
      const known = Number.isInteger(error.status) && error.status >= 400 && error.status < 500;
      send(known ? error.status : 503, { error: known || error.code === 'demo_database_missing' ? error.message : 'No se pudo conectar a la base de datos de la demo. Revisa la conexión e intenta de nuevo.', ...(error.code === 'demo_database_missing' ? { code: error.code } : {}) });
    }
  };
}
