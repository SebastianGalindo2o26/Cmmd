// Consultas sin solapamiento, pausadas fuera de pantalla y con espera ante fallos.
export function createDemoPoller({ poll, isActive, continuous = true, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let pending = null;
  let lastStarted = -Infinity;
  let lastRevision;
  let hotUntil = 0;
  let failures = 0;
  let stopped = false;
  function cancel() { if (timer !== null) clearTimer(timer); timer = null; }
  function schedule() {
    cancel();
    if (!continuous || stopped || !isActive()) return;
    const delay = failures ? Math.min(6000 * 2 ** (failures - 1), 60000) : now() < hotUntil ? 3000 : 12000;
    timer = setTimer(refresh, delay);
  }
  function refresh() {
    cancel();
    if (stopped || !isActive()) return Promise.resolve();
    if (pending) return pending;
    if (now() - lastStarted < 1000) { schedule(); return Promise.resolve(); }
    lastStarted = now();
    pending = Promise.resolve().then(poll).then((revision) => {
      if (revision !== lastRevision) { lastRevision = revision; hotUntil = now() + 60000; }
      failures = 0;
    }).catch(() => { failures = Math.min(failures + 1, 5); }).finally(() => { pending = null; schedule(); });
    return pending;
  }
  return { refresh, stop() { stopped = true; cancel(); } };
}
