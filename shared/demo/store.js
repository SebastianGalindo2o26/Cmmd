// Motor de demostración: datos ficticios, compartidos mediante el repositorio demo.
export const DEMO_STATE_KEY = 'ccmm_demo_state_v1';
export const demoDate = (value = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guatemala' }).format(new Date(value));
const money = (cents) => (cents / 100).toFixed(2);
const cents = (value) => Math.round(Number(value) * 100);
const clone = (value) => structuredClone(value);
function fail(message, status = 409) { throw Object.assign(new Error(message), { status }); }
function amount(value, allowZero = false) {
  if (!/^(0|[1-9]\d{0,7})(\.\d{1,2})?$/.test(String(value)) || (!allowZero && cents(value) <= 0)) fail('Ingresa un importe válido.', 400);
  return cents(value);
}

export function seedDemo(now = Date.now()) {
  const stamp = (minutes = 0) => new Date(now - minutes * 60000).toISOString();
  const categories = ['Entradas', 'Platos fuertes', 'Bebidas', 'Postres'].map((nombre, index) => ({ id: index + 1, nombre, orden: index, imagen_url: null }));
  const products = [
    ['Nachos de la casa', 'Totopos con queso, frijoles y pico de gallo.', 38, 1],
    ['Alitas BBQ', 'Seis alitas con salsa de la casa.', 52, 1],
    ['Papas con queso', 'Papas crujientes con queso fundido.', 28, 1],
    ['Hamburguesa clásica', 'Carne a la parrilla, vegetales y papas.', 48, 2],
    ['Pollo a la plancha', 'Pechuga con arroz y ensalada fresca.', 62, 2],
    ['Pasta cremosa', 'Pasta con salsa de la casa y parmesano.', 55, 2],
    ['Limonada', 'Limonada natural recién preparada.', 18, 3],
    ['Café americano', 'Café de Guatemala.', 15, 3],
    ['Agua pura', 'Botella de agua.', 10, 3],
    ['Té frío', 'Té de la casa con limón.', 16, 3],
    ['Pastel de chocolate', 'Una porción para terminar bien.', 28, 4],
    ['Flan de la casa', 'Flan casero con caramelo.', 24, 4],
    ['Desayuno chapín', 'Huevos, frijoles, plátano y tortillas.', 35, 2],
    ['Panqueques', 'Panqueques con fruta y miel.', 28, 2],
  ].map(([nombre, descripcion, precio, categoria_id], index) => ({ id: index + 1, nombre, descripcion, precio: precio.toFixed(2), categoria_id, activo: true, imagen_url: null, menus: index >= 12 ? ['desayuno'] : categoria_id === 3 ? ['desayuno', 'almuerzo_cena'] : ['almuerzo_cena'] }));
  const users = ['admin', 'mesero', 'cocina', 'cajero'].map((rol, index) => ({ id: index + 1, nombre: `${{ admin: 'Administrador', mesero: 'Mesero', cocina: 'Cocina', cajero: 'Cajero' }[rol]} Demo`, usuario: `${rol}_demo`, rol, activo: true }));
  users.push({ id: 5, nombre: 'Segundo Mesero Demo', usuario: 'mesero2_demo', rol: 'mesero', activo: true });
  const modifiers = [{ id: 1, producto_id: 4, nombre: 'Extra queso', precio_extra: '5.00', activo: true }, { id: 2, producto_id: 4, nombre: 'Extra tocino', precio_extra: '8.00', activo: true }, { id: 3, producto_id: 5, nombre: 'Extra aguacate', precio_extra: '7.00', activo: true }];
  const item = (id, producto_id, cantidad, estado, minutes, notas = '') => ({ id, producto_id, cantidad, precio_unitario: products[producto_id - 1].precio, producto_nombre: products[producto_id - 1].nombre, notas, modificadores: [], estado, enviado_cocina_at: stamp(minutes), anulado_at: null });
  return {
    version: 1, sequence: 100, folio: 42, categories, products, users, modifiers,
    tables: Array.from({ length: 8 }, (_, index) => ({ id: index + 1, numero: index + 1, activo: true })),
    orders: [
      { id: 1, mesa_id: 2, usuario_id: 2, estado: 'abierta', fecha_apertura: stamp(8), fecha_cierre: null, correlativo: null, fecha_correlativo: null, items: [item(1, 4, 1, 'preparando', 8, 'Sin cebolla'), item(2, 7, 2, 'listo', 8)], pagos: [] },
      { id: 2, mesa_id: 5, usuario_id: 2, estado: 'abierta', fecha_apertura: stamp(3), fecha_cierre: null, correlativo: null, fecha_correlativo: null, items: [item(3, 5, 2, 'pendiente', 3)], pagos: [] },
      { id: 3, mesa_id: 1, usuario_id: 2, estado: 'pagada', fecha_apertura: stamp(50), fecha_cierre: stamp(20), correlativo: 41, fecha_correlativo: demoDate(now), items: [item(4, 1, 1, 'entregado', 45), item(5, 7, 2, 'entregado', 45)], pagos: [{ id: 1, metodo: 'efectivo', monto: '74.00', turno_id: 1, creado_at: stamp(20), anulado_at: null }] },
    ],
    shifts: [{ id: 1, abierto_at: stamp(120), cerrado_at: null, fondo_inicial: '100.00' }],
    tickets: [{ id: 1, orden_id: 1, ticket: { mesa_numero: 2 }, status: 'printed', attempts: 1, created_at: stamp(8), last_error: null }],
    audit: [{ id: 1, creado_at: stamp(120), usuario_nombre: 'Administrador Demo', accion: 'abrir_caja', entidad: 'turno', entidad_id: '1', motivo: 'Inicio de la demostración', detalle: { fondo_inicial: '100.00' } }], responses: {},
  };
}

export function createDemoStore({ storage, emit = () => {}, now = Date.now }) {
  function load() {
    let state;
    try { state = JSON.parse(storage.getItem(DEMO_STATE_KEY)); } catch { /* Recuperar datos de demo dañados. */ }
    if (state?.version !== 1) { state = seedDemo(now()); storage.setItem(DEMO_STATE_KEY, JSON.stringify(state)); }
    // Actualiza datos ya guardados sin borrar cuentas ni reiniciar la demo.
    let changed = false;
    for (const table of state.tables) {
      if (table.activo === undefined) { table.activo = true; changed = true; }
    }
    for (const product of state.products) {
      if (product.menus === undefined) { product.menus = ['almuerzo_cena']; changed = true; }
    }
    if (!Array.isArray(state.notifications)) {
      state.notifications = [];
      for (const order of state.orders) {
        for (const item of order.items) {
          if (!item.enviado_cocina_at) continue;
          item.enviado_por ??= order.usuario_id;
          if (order.estado === 'abierta' && item.estado === 'listo' && !item.anulado_at) {
            state.notifications.push({ id: ++state.sequence, usuario_id: item.enviado_por, orden_id: order.id, item_id: item.id, creado_at: item.enviado_cocina_at, leida_at: null });
          }
        }
      }
      changed = true;
    }
    if (changed) storage.setItem(DEMO_STATE_KEY, JSON.stringify(state));
    return state;
  }
  function reset() { storage.setItem(DEMO_STATE_KEY, JSON.stringify(seedDemo(now()))); emit('demo_reiniciada', {}); }
  function request(path, options = {}) {
    const state = load();
    const url = new URL(path, 'https://demo.invalid');
    const route = url.pathname;
    const parts = route.split('/').filter(Boolean);
    const method = options.method ?? 'GET';
    const write = method !== 'GET';
    const body = options.body ? JSON.parse(options.body) : {};
    const events = [];
    const stamp = () => new Date(now()).toISOString();
    const nextId = () => ++state.sequence;
    const find = (list, id, label = 'Registro') => list.find((record) => record.id === Number(id)) ?? fail(`${label} no encontrado.`, 404);
    const operator = (fallback) => {
      const id = options.actorId ?? fallback;
      if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) fail('Selecciona un usuario válido.', 400);
      const user = find(state.users, id, 'Usuario');
      if (!user.activo || !['mesero', 'cajero', 'admin'].includes(user.rol)) fail('Este usuario no puede operar como mesero.', 403);
      return user.id;
    };
    const open = (order) => { if (order.estado !== 'abierta') fail('La cuenta debe estar abierta.'); };
    const paid = (order) => order.pagos.filter((payment) => !payment.anulado_at).reduce((sum, payment) => sum + cents(payment.monto), 0);
    const total = (order) => order.items.filter((item) => !item.anulado_at).reduce((sum, item) => sum + cents(item.precio_unitario) * item.cantidad, 0);
    const tableOrders = () => state.tables.filter((table) => table.activo).map((table) => {
      const order = state.orders.find((candidate) => candidate.mesa_id === table.id && candidate.estado === 'abierta');
      return { ...table, estado: order ? 'ocupada' : 'libre', orden_abierta_id: order?.id ?? null };
    });
    const detail = (order) => ({ ...order, mesa_numero: find(state.tables, order.mesa_id).numero, usuario_nombre: find(state.users, order.usuario_id).nombre, total: money(total(order)), total_pagado: money(paid(order)), saldo: money(total(order) - paid(order)), items: order.items.map((item) => ({ ...item, subtotal: money(cents(item.precio_unitario) * item.cantidad) })) });
    const notify = (event, payload) => events.push([event, clone(payload)]);
    const audit = (accion, id, motivo = 'Acción de demostración') => state.audit.unshift({ id: nextId(), creado_at: stamp(), usuario_nombre: 'Administrador Demo', accion, entidad: 'orden', entidad_id: String(id), motivo, detalle: { demo: true } });
    const shiftTotals = (shift) => {
      const payments = state.orders.flatMap((order) => order.pagos).filter((payment) => payment.turno_id === shift.id && !payment.anulado_at);
      return { ...shift, esperado_actual: money(cents(shift.fondo_inicial) + payments.filter((p) => p.metodo === 'efectivo').reduce((sum, p) => sum + cents(p.monto), 0)), tarjeta_actual: money(payments.filter((p) => p.metodo === 'tarjeta').reduce((sum, p) => sum + cents(p.monto), 0)) };
    };
    const key = options.headers?.['Idempotency-Key'];
    const responseKey = key ? `${options.actorId ?? 'anon'}:${method}:${route}:${key}` : null;
    if (write && responseKey && Object.hasOwn(state.responses, responseKey)) return clone(state.responses[responseKey]);
    let result;

    if (route === '/auth/config') result = { auth_required: false, demo: true };
    else if (route === '/auth/me') {
      const user = find(state.users, options.actorId ?? 1, 'Usuario');
      if (!user.activo) fail('La cuenta está inactiva.', 401);
      result = { autenticado: true, usuario: { ...user, sub: user.id } };
    }
    else if (route === '/auth/login') {
      const user = state.users.find((candidate) => candidate.usuario === body.usuario && candidate.activo);
      if (!user || body.password !== 'demo1234') fail('Para la demo usa admin_demo y la contraseña demo1234.', 401);
      result = { token: 'demo-local-session', usuario: user };
    } else if (route === '/notificaciones' && method === 'GET') {
      const userId = operator(url.searchParams.get('usuario_id'));
      const notifications = state.notifications.filter((notification) => notification.usuario_id === userId).flatMap((notification) => {
        const order = state.orders.find((candidate) => candidate.items.some((item) => item.id === notification.item_id));
        const item = order?.items.find((candidate) => candidate.id === notification.item_id);
        if (order?.estado !== 'abierta' || item?.estado !== 'listo' || item.anulado_at) return [];
        return [{ ...notification, orden_id: order.id, mesa_id: order.mesa_id, mesa_numero: find(state.tables, order.mesa_id).numero, producto_nombre: item.producto_nombre, cantidad: item.cantidad }];
      });
      notifications.sort((a, b) => Number(Boolean(a.leida_at)) - Number(Boolean(b.leida_at)) || new Date(b.creado_at) - new Date(a.creado_at) || b.id - a.id);
      result = { no_leidas: notifications.filter((notification) => !notification.leida_at).length, notificaciones: notifications.slice(0, 100) };
    } else if (parts[0] === 'notificaciones' && parts.length === 3 && parts[2] === 'leida' && method === 'PATCH') {
      const userId = operator(url.searchParams.get('usuario_id'));
      const notification = state.notifications.find((candidate) => candidate.id === Number(parts[1]) && candidate.usuario_id === userId);
      if (!notification) fail('Notificación no encontrada.', 404);
      notification.leida_at ??= stamp();
      result = { id: notification.id, usuario_id: notification.usuario_id, leida_at: notification.leida_at };
      notify('notificacion_leida', result);
    } else if (route === '/mesas' && method === 'GET') result = tableOrders();
    else if (route === '/mesas' && method === 'POST') {
      if (!Number.isInteger(body.numero) || body.numero < 1 || body.numero > 2147483647) fail('Número de mesa inválido.', 400);
      let table = state.tables.find((table) => table.numero === body.numero);
      if (table?.activo) fail('La mesa ya existe.');
      if (table) table.activo = true;
      else { table = { id: nextId(), numero: body.numero, activo: true }; state.tables.push(table); }
      result = { ...table, estado: 'libre', orden_abierta_id: null };
      notify('mesa_actualizada', { mesa_id: table.id });
      audit('agregar_mesa_demo', table.id);
    } else if (parts[0] === 'mesas' && parts.length === 2 && method === 'DELETE') {
      const table = find(state.tables, parts[1], 'Mesa');
      if (state.orders.some((order) => order.mesa_id === table.id && order.estado === 'abierta')) fail('No se puede quitar una mesa con cuenta abierta.');
      table.activo = false; result = null;
      notify('mesa_actualizada', { mesa_id: table.id }); audit('retirar_mesa_demo', table.id);
    } else if (parts[0] === 'mesas' && parts[2] === 'abrir' && method === 'POST') {
      const table = find(tableOrders(), parts[1], 'Mesa');
      if (table.orden_abierta_id) fail('La mesa ya está ocupada.');
      find(state.users, body.usuario_id, 'Usuario');
      const order = { id: nextId(), mesa_id: table.id, usuario_id: body.usuario_id, estado: 'abierta', fecha_apertura: stamp(), fecha_cierre: null, correlativo: null, fecha_correlativo: null, items: [], pagos: [] };
      state.orders.push(order); result = detail(order);
      notify('mesa_actualizada', { mesa_id: table.id });
    } else if (['categorias', 'productos', 'modificadores', 'usuarios'].includes(parts[0])) {
      const collection = { categorias: 'categories', productos: 'products', modificadores: 'modifiers', usuarios: 'users' }[parts[0]];
      const list = state[collection];
      if (method === 'GET') {
        const menu = url.searchParams.get('menu');
        if (collection === 'products' && menu !== null && !['desayuno', 'almuerzo_cena'].includes(menu)) fail('Menú inválido.', 400);
        result = list.filter((record) => (!url.searchParams.has('activo') || record.activo === (url.searchParams.get('activo') === 'true')) && (!url.searchParams.has('producto_id') || record.producto_id === Number(url.searchParams.get('producto_id'))));
        if (collection === 'products' && menu) result = result.filter((product) => product.menus.includes(menu));
        result = result.map((record) => ({ ...record, categoria_nombre: state.categories.find((category) => category.id === record.categoria_id)?.nombre ?? null }));
        if (collection === 'products' && parts.length === 2) result = find(result, parts[1], 'Producto');
      } else if (method === 'DELETE') {
        const record = find(list, parts[1]);
        if (collection === 'categories') {
          if (state.products.some((product) => product.categoria_id === record.id)) fail('Esta categoría tiene productos.');
          state[collection] = list.filter((candidate) => candidate.id !== record.id);
        } else record.activo = false;
        result = null;
      } else if (method === 'POST' || method === 'PUT') {
        if (!String(body.nombre ?? '').trim()) fail('Ingresa un nombre.', 400);
        const fields = { categories: ['nombre', 'orden'], products: ['nombre', 'descripcion', 'categoria_id', 'activo', 'menus'], modifiers: ['nombre', 'producto_id', 'activo'], users: ['nombre', 'usuario', 'rol', 'activo'] }[collection];
        const values = Object.fromEntries(fields.filter((field) => body[field] !== undefined).map((field) => [field, body[field]]));
        // La demo nunca conserva contraseñas escritas por visitantes.
        if (collection === 'products') {
          values.precio = money(amount(body.precio, true));
          if (body.menus !== undefined && (!Array.isArray(body.menus) || !body.menus.length || body.menus.length > 2 || new Set(body.menus).size !== body.menus.length || body.menus.some((menu) => !['desayuno', 'almuerzo_cena'].includes(menu)))) fail('Selecciona uno o ambos menús válidos.', 400);
          if (method === 'POST') values.menus ??= ['almuerzo_cena'];
        }
        if (collection === 'modifiers') { find(state.products, body.producto_id, 'Producto'); values.precio_extra = money(amount(body.precio_extra, true)); }
        if (collection === 'users' && list.some((user) => user.usuario === body.usuario && user.id !== Number(parts[1]))) fail('El usuario ya existe.');
        if (method === 'POST') { result = { id: nextId(), activo: true, ...values }; list.push(result); }
        else { result = find(list, parts[1]); Object.assign(result, values); }
      } else fail('Esta acción no está disponible en la demo.', 405);
      if (write) {
        audit(`demo_${method.toLowerCase()}_${parts[0]}`, result?.id ?? parts[1]);
        if (['products', 'categories'].includes(collection)) notify('catalogo_actualizado', {});
      }
    } else if (route === '/ordenes/cocina/activas') {
      result = state.orders.filter((order) => order.estado === 'abierta').map(detail).map((order) => ({ ...order, items: order.items.filter((item) => item.enviado_cocina_at && !item.anulado_at) })).filter((order) => order.items.length);
    } else if (parts[0] === 'ordenes' && parts[1] === 'dia') result = state.orders.filter((order) => order.fecha_correlativo === parts[2]).map(detail);
    else if (parts[0] === 'ordenes') {
      const order = find(state.orders, parts[1], 'Orden');
      if (parts.length === 2 && method === 'GET') result = detail(order);
      else if (parts[2] === 'liberar-vacia' && method === 'POST') {
        if (order.items.length || order.pagos.length || order.estado === 'pagada' || order.fusionada_en) fail('Solo se puede liberar una cuenta sin productos ni pagos.');
        order.estado = 'cancelada'; order.fecha_cierre = stamp(); result = { id: order.id, mesa_id: order.mesa_id, estado: order.estado };
        notify('mesa_actualizada', { mesa_id: order.mesa_id }); audit('liberar_mesa_vacia', order.id);
      } else {
        open(order);
        if (parts[2] === 'items' && parts.length === 3 && method === 'POST') {
          if (!Array.isArray(body.items) || !body.items.length) fail('Agrega productos a la ronda.', 400);
          const items = body.items.map((data) => {
            const product = find(state.products, data.producto_id, 'Producto');
            if (!product.activo || !Number.isInteger(data.cantidad) || data.cantidad < 1 || data.cantidad > 99) fail('Producto o cantidad inválidos.', 400);
            const modifiers = [...new Set(data.modificadores ?? [])].map((id) => {
              const modifier = find(state.modifiers, id, 'Extra');
              if (!modifier.activo || modifier.producto_id !== product.id) fail('El extra no corresponde al producto.');
              return modifier;
            });
            return { id: nextId(), producto_id: product.id, producto_nombre: product.nombre, precio_unitario: money(cents(product.precio) + modifiers.reduce((sum, modifier) => sum + cents(modifier.precio_extra), 0)), cantidad: data.cantidad, notas: data.notas ?? null, modificadores: modifiers, estado: 'pendiente', enviado_cocina_at: null, anulado_at: null };
          });
          order.items.push(...items); result = { orden_id: order.id, total: money(total(order)), items };
        } else if (parts[2] === 'enviar-cocina' && method === 'POST') {
          const senderId = operator(body.usuario_id ?? order.usuario_id);
          const hadRounds = order.items.some((item) => item.enviado_cocina_at);
          const items = order.items.filter((item) => !item.enviado_cocina_at && !item.anulado_at);
          if (!items.length) fail('No hay productos nuevos para enviar.');
          items.forEach((item) => { item.enviado_cocina_at = stamp(); item.enviado_por = senderId; });
          const event = hadRounds ? 'orden_actualizada' : 'nueva_orden';
          result = { evento: event, ...detail(order), items };
          state.tickets.unshift({ id: nextId(), orden_id: order.id, ticket: { mesa_numero: result.mesa_numero }, status: 'printed', attempts: 1, created_at: stamp(), last_error: null });
          notify(event, result); audit('enviar_ronda_demo', order.id);
        } else if (parts[2] === 'items' && parts[4] === 'estado' && method === 'PATCH') {
          const item = find(order.items, parts[3], 'Producto de la orden');
          if (!item.enviado_cocina_at || item.anulado_at) fail('Este producto no está en cocina.');
          if (!['preparando', 'listo', 'entregado'].includes(body.estado)) fail('Estado inválido.', 400);
          const changed = item.estado !== body.estado;
          if (changed && { pendiente: 'preparando', preparando: 'listo', listo: 'entregado' }[item.estado] !== body.estado && !(item.estado === 'pendiente' && body.estado === 'listo')) fail('Transición de estado inválida.');
          item.estado = body.estado; result = { orden_id: order.id, item_id: item.id, nuevo_estado: item.estado };
          if (changed) {
            notify('item_estado_cambiado', result);
            if (item.estado === 'listo' && !state.notifications.some((notification) => notification.item_id === item.id)) {
              const notification = { id: nextId(), usuario_id: item.enviado_por ?? order.usuario_id, orden_id: order.id, item_id: item.id, creado_at: stamp(), leida_at: null };
              state.notifications.push(notification);
              notify('notificacion_cocina', { ...notification, mesa_id: order.mesa_id, mesa_numero: find(state.tables, order.mesa_id).numero, producto_nombre: item.producto_nombre, cantidad: item.cantidad });
            }
          }
        } else if (parts[2] === 'pagos' && method === 'POST') {
          if (order.items.some((item) => !item.anulado_at && !item.enviado_cocina_at)) fail('Envía primero los productos a cocina.');
          const value = amount(body.monto);
          if (!['efectivo', 'tarjeta'].includes(body.metodo) || value > total(order) - paid(order)) fail('Método o monto de pago inválidos.', 400);
          const payment = { id: nextId(), metodo: body.metodo, monto: money(value), creado_at: stamp(), turno_id: state.shifts.find((shift) => !shift.cerrado_at)?.id ?? null, anulado_at: null };
          order.pagos.push(payment);
          if (paid(order) === total(order)) { order.estado = 'pagada'; order.fecha_cierre = stamp(); order.correlativo ??= state.folio++; order.fecha_correlativo ??= demoDate(now()); }
          result = { pago: payment, total: money(total(order)), total_pagado: money(paid(order)), saldo: money(total(order) - paid(order)), orden_cerrada: order.estado === 'pagada' ? detail(order) : null };
          notify(result.orden_cerrada ? 'orden_cerrada' : 'pago_registrado', result.orden_cerrada ?? { orden_id: order.id }); audit('pago_simulado', order.id);
        } else fail('Esta acción no está disponible en la demo.', 404);
      }
    } else if (parts[0] === 'reportes') {
      const date = url.searchParams.get('fecha') ?? demoDate(now());
      const orders = state.orders.filter((order) => order.estado === 'pagada' && order.fecha_correlativo === date);
      const top = new Map();
      orders.flatMap((order) => order.items).filter((item) => !item.anulado_at).forEach((item) => {
        const record = top.get(item.producto_id) ?? { id: item.producto_id, nombre: item.producto_nombre, cantidad: 0, value: 0 };
        record.cantidad += item.cantidad; record.value += item.cantidad * cents(item.precio_unitario); top.set(item.producto_id, record);
      });
      result = { fecha: date, resumen: { ordenes: orders.length, ventas: money(orders.reduce((sum, order) => sum + total(order), 0)), cobrado: money(orders.reduce((sum, order) => sum + paid(order), 0)) }, por_metodo: ['efectivo', 'tarjeta'].map((metodo) => { const payments = orders.flatMap((order) => order.pagos).filter((p) => !p.anulado_at && p.metodo === metodo); return { metodo, pagos: payments.length, total: money(payments.reduce((sum, p) => sum + cents(p.monto), 0)) }; }), productos_top: [...top.values()].sort((a, b) => b.cantidad - a.cantidad).map(({ value, ...product }) => ({ ...product, total: money(value) })) };
    } else if (route === '/operacion/ordenes' && method === 'GET') result = state.orders.map(detail).sort((a, b) => Number(b.estado === 'abierta') - Number(a.estado === 'abierta') || b.id - a.id);
    else if (route === '/operacion/auditoria' && method === 'GET') result = state.audit;
    else if (route === '/operacion/impresiones' && method === 'GET') result = { habilitada: true, tickets: state.tickets };
    else if (route === '/operacion/caja' && method === 'GET') { const active = state.shifts.find((shift) => !shift.cerrado_at); result = { abierto: active ? shiftTotals(active) : null, cierres: state.shifts.filter((shift) => shift.cerrado_at) }; }
    else if (parts[0] === 'operacion' && method === 'POST') {
      if (String(body.motivo ?? '').trim().length < 3) fail('Escribe un motivo de al menos tres caracteres.', 400);
      if (parts[1] === 'caja') {
        if (parts[2] === 'abrir') {
          if (state.shifts.some((shift) => !shift.cerrado_at)) fail('Ya hay un turno abierto.');
          result = { id: nextId(), abierto_at: stamp(), cerrado_at: null, fondo_inicial: money(amount(body.fondo_inicial, true)) }; state.shifts.push(result);
        } else {
          const shift = find(state.shifts, parts[2], 'Turno');
          if (shift.cerrado_at) fail('Este turno ya está cerrado.');
          const totals = shiftTotals(shift); const counted = amount(body.efectivo_contado, true);
          Object.assign(shift, { cerrado_at: stamp(), efectivo_esperado: totals.esperado_actual, efectivo_contado: money(counted), tarjeta: totals.tarjeta_actual, diferencia: money(counted - cents(totals.esperado_actual)) }); result = shift;
        }
      } else if (parts[1] === 'impresiones') {
        const job = find(state.tickets, parts[2], 'Ticket');
        if (parts[3] === 'reimprimir') { result = { ...job, id: nextId(), copia_de: job.id, created_at: stamp() }; state.tickets.unshift(result); }
        else { job.status = 'printed'; job.last_error = null; result = job; }
      } else if (parts[1] === 'ordenes') {
        const order = find(state.orders, parts[2], 'Orden');
        const action = parts.at(-1);
        if (parts[3] === 'pagos' && action === 'anular') {
          const payment = find(order.pagos, parts[4], 'Pago');
          if (payment.anulado_at || !['pagada', 'abierta'].includes(order.estado)) fail('Este pago no puede corregirse.');
          if (payment.turno_id && find(state.shifts, payment.turno_id).cerrado_at) fail('El turno del pago ya está cerrado.');
          if (state.orders.some((candidate) => candidate.id !== order.id && candidate.mesa_id === order.mesa_id && candidate.estado === 'abierta')) fail('La mesa está ocupada por otra cuenta.');
          if (!find(state.tables, order.mesa_id, 'Mesa').activo) fail('Reactiva la mesa antes de reabrir esta cuenta.');
          payment.anulado_at = stamp(); payment.anulacion_motivo = body.motivo; order.estado = 'abierta'; order.fecha_cierre = null;
        } else {
          open(order);
          if (parts[3] === 'items' && action === 'anular') {
            const item = find(order.items, parts[4], 'Línea');
            if (item.anulado_at) fail('La línea ya está anulada.');
            if (paid(order) && total(order) - cents(item.precio_unitario) * item.cantidad <= paid(order)) fail('Corrige primero los pagos de la cuenta.');
            item.anulado_at = stamp(); item.anulacion_motivo = body.motivo;
          } else if (action === 'cancelar') {
            if (paid(order)) fail('Anula primero los pagos vigentes.');
            order.items.forEach((item) => { item.anulado_at ??= stamp(); item.anulacion_motivo ??= body.motivo; }); order.estado = 'cancelada'; order.fecha_cierre = stamp();
          } else if (action === 'mover') {
            const table = find(tableOrders(), body.mesa_id, 'Mesa');
            if (table.estado !== 'libre') fail('La mesa destino está ocupada.');
            order.mesa_id = table.id;
          } else if (action === 'unir') {
            const destination = find(state.orders, body.destino_id, 'Cuenta destino'); open(destination);
            if (destination.id === order.id || destination.pagos.length || order.pagos.length) fail('Selecciona otra cuenta sin historial de pagos.');
            destination.items.push(...order.items); order.items = []; order.estado = 'cancelada'; order.fusionada_en = destination.id; order.fecha_cierre = stamp();
            notify('operacion_actualizada', { orden_ids: [destination.id] });
          } else fail('Esta operación no está disponible en la demo.', 404);
        }
        result = detail(order); notify('operacion_actualizada', { orden_ids: [order.id] });
      } else fail('Esta operación no está disponible en la demo.', 404);
      audit(`demo_${parts.at(-1)}`, parts[2] ?? result.id, body.motivo);
    } else fail('Esta función no está disponible en la demo.', 404);

    if (write) {
      if (responseKey) state.responses[responseKey] = clone(result);
      storage.setItem(DEMO_STATE_KEY, JSON.stringify(state));
      events.forEach(([event, payload]) => emit(event, payload));
    }
    return clone(result);
  }
  return { request, reset, snapshot: () => clone(load()) };
}
