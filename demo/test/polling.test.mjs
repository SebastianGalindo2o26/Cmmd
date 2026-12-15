import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoPoller } from '../../shared/demo/polling.js';

function setup({ continuous = true } = {}) {
  let time = 0; let timer; let calls = 0; let active = true; let down = false; let revision = 1;
  const controller = createDemoPoller({
    poll: async () => { calls += 1; if (down) throw new Error('Sin conexión'); return revision; },
    isActive: () => active, continuous, now: () => time,
    setTimer(fn, delay) { timer = { fn, at: time + delay }; return timer; },
    clearTimer(value) { if (timer === value) timer = undefined; },
  });
  return { controller, get calls() { return calls; }, get delay() { return timer ? timer.at - time : null; },
    set active(value) { active = value; }, set down(value) { down = value; }, change() { revision += 1; },
    async advance(duration) {
      const target = time + duration;
      while (timer && timer.at <= target) { const current = timer; timer = undefined; time = current.at; await current.fn(); }
      time = target;
    },
  };
}

test('agrupa eventos simultáneos y pausa consultas al ocultar o desconectar', async () => {
  const s = setup();
  await Promise.all([s.controller.refresh(), s.controller.refresh(), s.controller.refresh()]);
  assert.equal(s.calls, 1);
  await s.advance(2999); assert.equal(s.calls, 1);
  await s.advance(1); assert.equal(s.calls, 2);
  s.active = false; await s.controller.refresh(); await s.advance(60000);
  assert.equal(s.calls, 2); assert.equal(s.delay, null);
  s.active = true; await s.controller.refresh(); assert.equal(s.calls, 3);
  s.controller.stop(); await s.advance(60000); assert.equal(s.calls, 3);
});

test('reduce frecuencia en reposo y vuelve a actividad al cambiar revisión', async () => {
  const s = setup(); await s.controller.refresh(); await s.advance(60000);
  assert.equal(s.calls, 21); assert.equal(s.delay, 12000);
  s.change(); await s.advance(12000); assert.equal(s.delay, 3000);
  s.controller.stop();
});

test('espera cada vez más ante fallos y recupera la frecuencia al reconectar', async () => {
  const s = setup(); s.down = true; await s.controller.refresh();
  for (const delay of [6000, 12000, 24000, 48000, 60000]) {
    assert.equal(s.delay, delay); await s.advance(delay);
  }
  s.down = false; await s.advance(1000); await s.controller.refresh();
  assert.equal(s.delay, 3000); s.controller.stop();
});

test('la portada solo consulta al abrir o recuperar foco, sin temporizador periódico', async () => {
  const s = setup({ continuous: false }); await s.controller.refresh(); await s.advance(120000);
  assert.equal(s.calls, 1); assert.equal(s.delay, null);
  await s.controller.refresh(); assert.equal(s.calls, 2);
});
