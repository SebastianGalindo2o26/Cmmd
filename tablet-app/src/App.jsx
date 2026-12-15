import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { clearSession, getToken, getUser, saveSession } from './auth.js';
import { PaymentDialog, PaymentReceipt } from './components/PaymentDialog.jsx';
import { KitchenNotifications } from './components/KitchenNotifications.jsx';
import { AccountMenu } from '../../shared/AccountMenu.jsx';
import { MenuSelector } from '../../shared/MenuSelector.jsx';
import { DEFAULT_MENU, inMenu } from '../../shared/menus.js';
import { useSocket } from './hooks/useSocket.js';
import { enqueue, listPending, pendingCount, removePending } from './offlineQueue.js';
import { isDemo, sessionKey } from '../../shared/demo/client.js';

const currency = new Intl.NumberFormat('es-GT', {
  style: 'currency',
  currency: import.meta.env.VITE_CURRENCY || 'GTQ',
});


function money(value) {
  return currency.format(Number(value ?? 0));
}

function operationKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `tablet-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function isNetworkError(error) {
  return !navigator.onLine || error?.name === 'TypeError' || error?.message === 'Failed to fetch';
}

function App() {
  const [tables, setTables] = useState([]);
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [modifiers, setModifiers] = useState([]);
  const [categoryId, setCategoryId] = useState(null);
  const [menuId, setMenuId] = useState(DEFAULT_MENU);
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState(null);
  const [cart, setCart] = useState([]);
  const [modifierProduct, setModifierProduct] = useState(null);
  const [modifierNote, setModifierNote] = useState('');
  const [modifierSelection, setModifierSelection] = useState([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [pendingSync, setPendingSync] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [kitchenNotificationRevision, setKitchenNotificationRevision] = useState(0);
  const [loginOpen, setLoginOpen] = useState(false);
  const [authMode, setAuthMode] = useState('checking');
  const [loginError, setLoginError] = useState(null);
  const [accessError, setAccessError] = useState(null);
  const [loginForm, setLoginForm] = useState({ usuario: '', password: '' });
  const [session, setSession] = useState(getUser);
  const [sessionToken, setSessionToken] = useState(getToken);
  const [userId, setUserId] = useState(() => Number(
    getUser()?.id || localStorage.getItem(sessionKey('pos_usuario_id')) || import.meta.env.VITE_USUARIO_ID || 1,
  ));
  const workspaceAllowed = authMode === 'optional' || (authMode === 'required' && Boolean(session && sessionToken));

  async function checkAccess() {
    setAuthMode('checking');
    setAccessError(null);
    try {
      const settings = await api('/auth/config');
      if (getToken()) {
        try {
          const { usuario } = await api('/auth/me');
          if (!['mesero', 'cajero', 'admin'].includes(usuario.rol)) {
            throw new Error('Esta cuenta no tiene permisos para usar la tablet.');
          }
          const user = { ...usuario, id: Number(usuario.sub) };
          saveSession({ token: getToken(), usuario: user });
          setSession(user);
          saveUserId(user.id);
        } catch (error) {
          if (isNetworkError(error) || (error.status && error.status !== 401)) throw error;
          clearSession();
          setSession(null);
          setSessionToken(null);
          setLoginError(error.status === 401 ? 'Tu sesión venció. Inicia sesión para continuar.' : error.message);
        }
      } else {
        setSession(null);
      }
      setAuthMode(settings.auth_required ? 'required' : 'optional');
    } catch (error) {
      setAccessError(isDemo ? error.message : 'No se pudo conectar con el restaurante. Revisa la conexión y vuelve a intentar.');
      setAuthMode('error');
    }
  }

  useEffect(() => {
    if (!cart.length) return;
    function warnBeforeLeaving(event) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [cart.length]);

  async function loadTables() {
    setTables(await api('/mesas'));
  }

  async function loadOrder(orderId) {
    const current = await api(`/ordenes/${orderId}`);
    setOrder((previous) => previous?.id === current.id
      ? (current.estado === 'abierta' ? current : null) : previous);
    return current;
  }

  async function loadInitial() {
    try {
      const [tableData, categoryData, productData, modifierData] = await Promise.all([
        api('/mesas'),
        api('/categorias'),
        api('/productos?activo=true'),
        api('/modificadores?activo=true'),
      ]);
      setTables(tableData);
      setCategories(categoryData);
      setProducts(productData);
      setModifiers(modifierData);
      setCategoryId((current) => current ?? categoryData[0]?.id ?? null);
    } catch (error) {
      handleError(error);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    checkAccess();
    pendingCount().then(setPendingSync).catch(() => {});
  }, []);

  useEffect(() => {
    function handleOnline() {
      setOnline(true);
      if (workspaceAllowed) flushOfflineQueue();
      else if (authMode === 'error') checkAccess();
    }
    function handleOffline() {
      setOnline(false);
      showMessage('Sin conexión. Las rondas de cuentas abiertas se guardarán para sincronizarse; una mesa nueva necesita conexión.', 'info');
    }
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [workspaceAllowed, authMode, syncing, order?.id]);

  useEffect(() => {
    if (!workspaceAllowed) return;
    setLoading(true);
    loadInitial();
    flushOfflineQueue();
  }, [workspaceAllowed]);

  useEffect(() => {
    if (!workspaceAllowed) return;
    function refresh() {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      loadInitial();
      if (order?.id) loadOrder(order.id).catch(handleError);
    }
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, [workspaceAllowed, order?.id]);

  const connected = useSocket({
    demo_actualizada: () => {
      setKitchenNotificationRevision((revision) => revision + 1);
      loadInitial();
      if (order?.id) loadOrder(order.id).catch(handleError);
    },
    catalogo_actualizado: () => loadInitial(),
    operacion_actualizada: async (payload) => {
      setKitchenNotificationRevision((revision) => revision + 1);
      try {
        await loadTables();
        if (order?.id && payload.orden_ids.includes(order.id)) {
          const updated = await api(`/ordenes/${order.id}`);
          setPaymentOpen(false);
          if (updated.estado === 'abierta') setOrder(updated);
          else {
            // El carrito se conserva para reasignarlo explícitamente a una mesa.
            setOrder(null);
          }
          showMessage('La cuenta fue corregida desde administración. Revisa la mesa y los productos antes de continuar.', 'info');
        }
      } catch (error) { handleError(error); }
    },
    conexion_lista: () => {
      setKitchenNotificationRevision((revision) => revision + 1);
      loadInitial();
      if (order?.id) loadOrder(order.id).catch(handleError);
    },
    mesa_actualizada: (payload) => {
      loadTables().catch(handleError);
      if (order?.id && order.mesa_id === payload.mesa_id) loadOrder(order.id).catch(handleError);
    },
    item_estado_cambiado: (payload) => {
      setOrder((current) => {
        if (!current || current.id !== payload.orden_id) return current;
        return {
          ...current,
          items: current.items.map((item) => item.id === payload.item_id
            ? { ...item, estado: payload.nuevo_estado }
            : item),
        };
      });
    },
    orden_actualizada: (payload) => {
      if (order?.id === payload.id) loadOrder(payload.id).catch(handleError);
    },
    pago_registrado: (payload) => {
      if (order?.id === payload.orden_id) loadOrder(payload.orden_id).catch(handleError);
    },
    orden_cerrada: (payload) => {
      setKitchenNotificationRevision((revision) => revision + 1);
      if (order?.id === payload.id) {
        setReceipt({ ...payload, mesa_numero: order.mesa_numero });
        setPaymentOpen(false);
        setOrder(null);
        setCart([]);
        showMessage(`Orden #${payload.correlativo} cobrada; mesa liberada.`, 'success');
      }
      loadTables().catch(handleError);
    },
    notificacion_cocina: (notification) => {
      setKitchenNotificationRevision((revision) => revision + 1);
      showMessage(`Mesa ${notification.mesa_numero}: ${notification.cantidad} × ${notification.producto_nombre} listo. Recoge en cocina.`, 'success');
    },
    notificacion_leida: () => setKitchenNotificationRevision((revision) => revision + 1),
  }, {
    token: sessionToken,
    userId,
    enabled: workspaceAllowed,
    onAuthRequired: () => handleError({ status: 401 }),
  });

  const menuProducts = useMemo(() => products.filter((product) => inMenu(product, menuId)), [products, menuId]);
  const menuCategories = useMemo(() => {
    const list = categories.filter((category) => menuProducts.some((product) => product.categoria_id === category.id));
    if (menuProducts.some((product) => product.categoria_id === null)) list.push({ id: null, nombre: 'Sin categoría' });
    return list;
  }, [categories, menuProducts]);
  const selectedCategoryId = menuCategories.some((category) => category.id === categoryId) ? categoryId : menuCategories[0]?.id ?? null;
  const visibleProducts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return menuProducts.filter((product) => (
      product.categoria_id === selectedCategoryId
      && (!query || `${product.nombre} ${product.descripcion ?? ''}`.toLocaleLowerCase().includes(query))
    ));
  }, [menuProducts, selectedCategoryId, search]);

  const cartTotal = useMemo(
    () => cart.reduce((total, item) => total + Number(item.precio) * item.cantidad, 0),
    [cart],
  );

  const hasUnsentItems = order?.items?.some((item) => !item.anulado_at && !item.enviado_cocina_at) ?? false;

  async function flushOfflineQueue() {
    if (!navigator.onLine || syncing || (authMode !== 'optional' && !getToken())) return;
    setSyncing(true);
    try {
      const pending = await listPending();
      let completed = 0;
      for (const operation of pending) {
        try {
          await api(operation.path, {
            method: operation.method,
            ...(operation.body ? { body: JSON.stringify(operation.body) } : {}),
            headers: { 'Idempotency-Key': operation.key },
          });
          await removePending(operation.id);
          completed += 1;
        } catch (error) {
          if (error.status === 401) handleError(error);
          if (!isNetworkError(error)) {
            showMessage(`No se pudo sincronizar una operación pendiente: ${error.message}`, 'error');
          }
          break;
        }
      }
      const remaining = await pendingCount();
      setPendingSync(remaining);
      if (completed > 0) {
        showMessage(`${completed} operación${completed === 1 ? '' : 'es'} offline sincronizada${completed === 1 ? '' : 's'}.`, 'success');
        if (order?.id) await loadOrder(order.id).catch(() => {});
        await loadTables().catch(() => {});
      }
    } finally {
      setSyncing(false);
    }
  }

  function showMessage(text, type = 'info') {
    setMessage({ text, type });
  }

  function handleError(error) {
    if (error.status === 401) {
      clearSession();
      setSession(null);
      setSessionToken(null);
      setAuthMode('required');
      setLoginOpen(true);
      setLoginError('Inicia sesión para continuar. Tu ronda se conserva en este dispositivo.');
      return;
    }
    showMessage(error.message ?? 'Ocurrió un error', 'error');
  }

  async function login(event) {
    event.preventDefault();
    setBusy(true);
    setLoginError(null);
    try {
      const result = await api('/auth/login', {
        method: 'POST',
        body: JSON.stringify(loginForm),
      });
      if (!['mesero', 'cajero', 'admin'].includes(result.usuario.rol)) {
        throw new Error('Esta cuenta no tiene permisos para usar la tablet.');
      }
      saveSession(result);
      setSession(result.usuario);
      setSessionToken(result.token);
      saveUserId(result.usuario.id);
      setLoginOpen(false);
      setLoginForm({ usuario: '', password: '' });
      showMessage(`Sesión iniciada como ${result.usuario.nombre}.`, 'success');
    } catch (error) {
      setLoginError(error.message ?? 'No se pudo iniciar sesión');
    } finally {
      setBusy(false);
    }
  }

  function confirmDiscardCart() {
    return !cart.length || window.confirm('Hay productos sin enviar a cocina. Si continúas se descartarán del carrito. ¿Deseas continuar?');
  }

  function changeTable(event) {
    if (busy || !confirmDiscardCart()) return;
    event.currentTarget.parentElement.querySelector('.table-button')?.focus();
    setOrder(null);
    setCart([]);
    setPaymentOpen(false);
  }

  function logout() {
    if (busy || !confirmDiscardCart()) return;
    clearSession();
    setSession(null);
    setSessionToken(null);
    setOrder(null);
    setCart([]);
    setPaymentOpen(false);
    setLoginError(null);
    setLoginOpen(authMode === 'required');
    showMessage('Sesión cerrada.', 'info');
  }

  function saveUserId(value) {
    const next = Number(value);
    setUserId(next);
    if (Number.isInteger(next) && next > 0) {
      localStorage.setItem(sessionKey('pos_usuario_id'), String(next));
    }
  }

  async function selectTable(table) {
    if (busy || order?.mesa_id === table.id) return;
    if (!confirmDiscardCart()) return;
    if (!Number.isInteger(userId) || userId <= 0) {
      showMessage('Ingresa un ID de usuario válido.', 'error');
      return;
    }

    setBusy(true);
    setMessage(null);
    try {
      const selected = table.orden_abierta_id
        ? await api(`/ordenes/${table.orden_abierta_id}`)
        : { id: null, mesa_id: table.id, mesa_numero: table.numero, estado: 'abierta', items: [], pagos: [], total: '0.00', saldo: '0.00' };
      if (selected.estado !== 'abierta') throw new Error('La cuenta ya se cerró. Selecciona la mesa de nuevo.');
      setOrder(selected);
      setCart([]);
      setPaymentOpen(false);
      await loadTables();
      return selected;
    } catch (error) {
      handleError(error);
      await loadTables().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  async function openKitchenNotification(notification) {
    if (busy) return false;
    if (order?.id === notification.orden_id) return true;
    try {
      const latest = await api('/mesas');
      setTables(latest);
      const table = latest.find((candidate) => candidate.orden_abierta_id === notification.orden_id);
      if (!table) {
        setKitchenNotificationRevision((revision) => revision + 1);
        showMessage('La cuenta ya se cerró o cambió. Revisa los avisos de cocina.', 'info');
        return false;
      }
      return Boolean(await selectTable(table));
    } catch (error) { handleError(error); return false; }
  }

  async function releaseEmptyTable() {
    if (!order?.id || busy || cart.length) return;
    setBusy(true);
    try {
      await api(`/ordenes/${order.id}/liberar-vacia`, { method: 'POST' });
      setOrder(null);
      setPaymentOpen(false);
      await loadTables();
      showMessage('Mesa liberada. Ya puedes comenzar una orden nueva.', 'success');
    } catch (error) {
      handleError(error);
      await loadOrder(order.id).catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  function addProduct(product, notas = '', selectedModifiers = []) {
    if (!order) {
      showMessage('Selecciona una mesa antes de agregar productos.', 'error');
      return;
    }
    setCart((current) => {
      const modifierKey = selectedModifiers.map((modifier) => modifier.id).sort().join(',');
      const existing = current.find((item) => item.producto_id === product.id
        && item.notas === notas
        && item.modificadores.map((modifier) => modifier.id).sort().join(',') === modifierKey);
      if (existing) {
        return current.map((item) => item.producto_id === product.id
          && item.notas === notas
          && item.modificadores.map((modifier) => modifier.id).sort().join(',') === modifierKey
          ? { ...item, cantidad: item.cantidad + 1 }
          : item);
      }
      return [...current, {
        lineId: `${product.id}-${Date.now()}-${Math.random()}`,
        producto_id: product.id,
        nombre: product.nombre,
        precio: (Number(product.precio) + selectedModifiers.reduce((sum, modifier) => sum + Number(modifier.precio_extra), 0)).toFixed(2),
        cantidad: 1,
        notas,
        modificadores: selectedModifiers,
      }];
    });
  }

  function openProduct(product) {
    if (!order) {
      showMessage('Selecciona una mesa antes de agregar productos.', 'error');
      return;
    }
    setModifierProduct(product);
    setModifierNote('');
    setModifierSelection([]);
  }

  function confirmProduct() {
    if (!modifierProduct) return;
    addProduct(modifierProduct, notesOrNull(modifierNote) ?? '', modifierSelection);
    setModifierProduct(null);
    setModifierNote('');
    setModifierSelection([]);
  }

  function updateCartItem(lineId, changes) {
    setCart((current) => current
      .map((item) => item.lineId === lineId ? { ...item, ...changes } : item)
      .filter((item) => item.cantidad > 0));
  }

  async function sendToKitchen() {
    if (!order || (!cart.length && !hasUnsentItems) || busy) return;
    setBusy(true);
    setMessage(null);
    let orderId = order.id;
    if (!orderId) {
      try {
        // Consultar de nuevo evita abrir con el estado anterior de otra tablet.
        const latestTables = await api('/mesas');
        setTables(latestTables);
        const table = latestTables.find((candidate) => candidate.id === order.mesa_id);
        let selected;
        if (table?.orden_abierta_id) {
          selected = await api(`/ordenes/${table.orden_abierta_id}`);
        } else {
          try {
            selected = await api(`/mesas/${order.mesa_id}/abrir`, {
              method: 'POST', body: JSON.stringify({ usuario_id: userId }),
            });
          } catch (error) {
            if (error.status !== 409) throw error;
            const updatedTables = await api('/mesas');
            setTables(updatedTables);
            const updatedTable = updatedTables.find((candidate) => candidate.id === order.mesa_id);
            if (!updatedTable?.orden_abierta_id) throw error;
            selected = await api(`/ordenes/${updatedTable.orden_abierta_id}`);
          }
        }
        if (selected.estado !== 'abierta') throw new Error('La cuenta ya se cerró. Revisa la mesa antes de enviar.');
        orderId = selected.id;
        setOrder(selected);
        await loadTables();
      } catch (error) {
        if (isNetworkError(error)) showMessage('Se necesita conexión para abrir la mesa. Los productos siguen en tu carrito; vuelve a enviar al recuperar la red.', 'info');
        else handleError(error);
        setBusy(false);
        return;
      }
    }
    const items = cart.map(({ producto_id, cantidad, notas, modificadores }) => ({
      producto_id,
      cantidad,
      notas: notesOrNull(notas),
      modificadores: modificadores.map((modifier) => modifier.id),
    }));
    const itemOperation = cart.length ? {
      orderId,
      path: `/ordenes/${orderId}/items`,
      method: 'POST',
      body: { items },
      key: operationKey(),
    } : null;
    const sendOperation = {
      orderId,
      path: `/ordenes/${orderId}/enviar-cocina`,
      method: 'POST',
      body: { usuario_id: userId },
      key: operationKey(),
    };
    try {
      if (cart.length) {
        await api(itemOperation.path, {
          method: 'POST',
          body: JSON.stringify(itemOperation.body),
          headers: { 'Idempotency-Key': itemOperation.key },
        });
        setCart([]);
      }
      const sent = await api(sendOperation.path, {
        method: 'POST',
        body: JSON.stringify(sendOperation.body),
        headers: { 'Idempotency-Key': sendOperation.key },
      });
      await loadOrder(orderId);
      showMessage(
        sent.evento === 'nueva_orden' ? 'Orden enviada a cocina.' : 'Nueva ronda enviada a cocina.',
        'success',
      );
    } catch (error) {
      if (isNetworkError(error) && !isDemo) {
        if (itemOperation) await enqueue(itemOperation);
        await enqueue(sendOperation);
        setCart([]);
        setPendingSync(await pendingCount());
        showMessage('Sin conexión: la ronda quedó guardada y se enviará automáticamente al volver la red.', 'info');
      } else {
        handleError(error);
        if (order?.id) loadOrder(order.id).catch(() => {});
      }
    } finally {
      setBusy(false);
    }
  }

  function notesOrNull(notes) {
    const trimmed = notes.trim();
    return trimmed || null;
  }

  function openPayment() {
    if (!order || busy) return;
    if (cart.length || hasUnsentItems) {
      showMessage('Envía a cocina todos los productos antes de cobrar.', 'error');
      return;
    }
    if (Number(order.total) <= 0) {
      showMessage('Agrega productos antes de cobrar la orden.', 'error');
      return;
    }
    setMessage(null);
    setPaymentOpen(true);
  }

  async function registerPayment(payment) {
    if (!order || busy) return;
    const currentOrder = order;
    setBusy(true);
    setMessage(null);
    try {
      const result = await api(`/ordenes/${currentOrder.id}/pagos`, {
        method: 'POST',
        body: JSON.stringify(payment),
      });

      if (result.orden_cerrada) {
        setReceipt({ ...result.orden_cerrada, mesa_numero: currentOrder.mesa_numero });
        setPaymentOpen(false);
        setOrder(null);
        setCart([]);
        await loadTables();
        showMessage(
          `Orden #${result.orden_cerrada.correlativo} cobrada; mesa liberada.`,
          'success',
        );
      } else {
        await loadOrder(currentOrder.id);
        showMessage(`Pago registrado. Saldo pendiente: ${money(result.saldo)}.`, 'success');
      }
    } catch (error) {
      handleError(error);
      await loadOrder(currentOrder.id).catch(() => {
        setPaymentOpen(false);
        setOrder(null);
      });
      await loadTables().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  if (authMode === 'checking' || authMode === 'error') {
    return (
      <main className="access-screen">
        <section className="access-card" aria-live="polite">
          <p className="eyebrow">POS · MESERO</p>
          <h1>{accessError ? 'Sin conexión al restaurante' : 'Conectando al restaurante…'}</h1>
          <p>{accessError ?? 'Comprobando el acceso de este dispositivo.'}</p>
          {accessError && <button className="primary" onClick={checkAccess}>Volver a intentar</button>}
        </section>
      </main>
    );
  }

  if (loginOpen || !workspaceAllowed) {
    const required = authMode === 'required' && !sessionToken;
    return (
      <main className="access-screen">
        <form className="access-card" onSubmit={login}>
          <p className="eyebrow">POS · MESERO</p>
          <h1>Iniciar sesión</h1>
          <p>{required ? 'Ingresa con tu cuenta para atender las mesas.' : 'Puedes usar tu cuenta o volver al modo sin sesión.'}</p>
          {loginError && <div className="notice error" role="alert">{loginError}</div>}
          <label htmlFor="login-user">Usuario</label>
          <input id="login-user" name="username" required autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} value={loginForm.usuario} onChange={(event) => setLoginForm({ ...loginForm, usuario: event.target.value })} disabled={busy} />
          <label htmlFor="login-password">Contraseña</label>
          <input id="login-password" name="password" required type="password" autoComplete="current-password" value={loginForm.password} onChange={(event) => setLoginForm({ ...loginForm, password: event.target.value })} disabled={busy} />
          <button className="primary" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
          {!required && <button type="button" className="secondary" disabled={busy} onClick={() => { setLoginOpen(false); setLoginError(null); }}>Volver a las mesas</button>}
        </form>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar has-account-menu has-notification-controls">
        <div>
          <p className="eyebrow">POS · MESERO</p>
          <h1>{order ? `Mesa ${order.mesa_numero}` : 'Selecciona una mesa'}</h1>
          <p className="topbar-subtitle">Toca un producto para agregarlo a la ronda actual</p>
        </div>
        <div className="topbar-actions">
          <span className={`connection ${connected && online ? 'online' : 'offline'}`}>
            {online ? (connected ? 'En línea' : 'Reconectando') : 'Sin conexión'}
          </span>
          {(pendingSync > 0 || syncing) && <span className="sync-status">{syncing ? 'Sincronizando…' : `${pendingSync} pendiente${pendingSync === 1 ? '' : 's'}`}</span>}
        </div>
        <div className="tablet-header-controls">
          <KitchenNotifications key={userId} userId={userId} token={sessionToken} refreshKey={kitchenNotificationRevision} onError={handleError} onOpenTable={openKitchenNotification} />
          <AccountMenu user={session} disabled={busy} onLogout={logout} onLogin={() => { setLoginError(null); setLoginOpen(true); }}>
            {!session && <label className="account-field">Operador (ID)<input type="number" min="1" value={Number.isNaN(userId) ? '' : userId} onChange={(event) => saveUserId(event.target.value)} disabled={Boolean(order || busy)} /></label>}
          </AccountMenu>
        </div>
      </header>

      {message && (
        <div className={`notice ${message.type}`} role="status">
          <span>{message.text}</span>
          <button aria-label="Cerrar mensaje" onClick={() => setMessage(null)}>×</button>
        </div>
      )}

      {!order && <section className="table-picker-heading"><div><p className="eyebrow">INICIO RÁPIDO</p><h2>Elige una mesa para comenzar</h2></div><span>{tables.filter((table) => table.estado === 'libre').length} libres</span></section>}
      <section className="tables-strip" aria-label="Mesas">
        {loading && <p>Cargando mesas…</p>}
        {!loading && !tables.length && <p>No hay mesas. Créelas desde la API antes de comenzar.</p>}
        {tables.map((table) => (
          <div key={table.id} className="table-tile">
            <button
              type="button"
              className={`table-button ${table.estado} ${order?.mesa_id === table.id ? 'selected' : ''}`}
              aria-pressed={order?.mesa_id === table.id}
              onClick={() => selectTable(table)}
              disabled={busy || (table.estado === 'ocupada' && !table.orden_abierta_id)}
            >
              <strong>Mesa {table.numero}</strong>
              <span>{table.estado === 'libre' ? 'Libre' : 'Continuar orden'}</span>
            </button>
            {order?.mesa_id === table.id && <button type="button" className="table-deselect" aria-label={`Salir de mesa ${table.numero}`} title="Salir de esta mesa" onClick={changeTable} disabled={busy}>
              <svg aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>}
          </div>
        ))}
      </section>

      <MenuSelector value={menuId} onChange={(value) => { setMenuId(value); setCategoryId(null); setSearch(''); }} />
      <section className={`workspace ${!order ? 'disabled' : ''}`}>
        <nav className="categories" aria-label="Categorías">
          <h2>Categorías</h2>
          {menuCategories.map((category) => (
            <button
              key={category.id ?? 'sin-categoria'}
              className={category.id === selectedCategoryId ? 'active' : ''}
              onClick={() => setCategoryId(category.id)}
            >
              {category.nombre}
            </button>
          ))}
        </nav>

        <section className="products">
          <div className="section-heading product-heading">
            <div>
              <p className="eyebrow">MENÚ</p>
              <h2>{menuCategories.find((item) => item.id === selectedCategoryId)?.nombre ?? 'Productos'}</h2>
            </div>
            <div className="search-field">
              <span className="sr-only">Buscar producto</span>
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar producto" />
              {search && <button type="button" onClick={() => setSearch('')} aria-label="Limpiar búsqueda">×</button>}
            </div>
          </div>
          <div className="product-grid">
            {visibleProducts.map((product) => (
              <button key={product.id} className="product-card" disabled={busy} onClick={() => openProduct(product)} aria-label={`Agregar ${product.nombre}`}>
                <strong>{product.nombre}</strong>
                {product.descripcion && <small>{product.descripcion}</small>}
                <span>{money(product.precio)}</span>
              </button>
            ))}
            {!visibleProducts.length && <p className="empty">{menuProducts.length ? 'No hay productos que coincidan con la búsqueda.' : 'Este menú todavía no tiene productos. Asígnalos desde Administración.'}</p>}
          </div>
        </section>

        <aside className="order-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">ORDEN ACTUAL</p>
              <h2>{order ? (order.id ? `#${order.id}` : `Mesa ${order.mesa_numero} · Ronda nueva`) : 'Sin mesa'}</h2>
            </div>
            {order && <span>{order.items.length} guardados</span>}
          </div>

          <div className="order-items">
            {order?.items.filter((item) => !item.anulado_at).map((item) => (
              <article className="saved-item" key={item.id}>
                <div>
                  <strong>{item.cantidad} × {item.producto_nombre}</strong>
                  {item.modificadores?.length > 0 && <small>Extra: {item.modificadores.map((modifier) => modifier.nombre).join(', ')}</small>}
                  {item.notas && <small>{item.notas}</small>}
                </div>
                <span className={`status ${item.estado}`}>{item.estado}</span>
              </article>
            ))}

            {cart.map((item) => (
              <article className="cart-item" key={item.lineId}>
                <div className="cart-line">
                  <strong>{item.nombre}</strong>
                  <span>{money(Number(item.precio) * item.cantidad)}</span>
                </div>
                {item.modificadores?.length > 0 && <small>Extra: {item.modificadores.map((modifier) => modifier.nombre).join(', ')}</small>}
                <div className="quantity">
                  <button type="button" disabled={busy} onClick={() => updateCartItem(item.lineId, { cantidad: item.cantidad - 1 })}>−</button>
                  <span>{item.cantidad}</span>
                  <button type="button" disabled={busy} onClick={() => updateCartItem(item.lineId, { cantidad: item.cantidad + 1 })}>+</button>
                </div>
                <input
                  value={item.notas}
                  disabled={busy}
                  maxLength="500"
                  placeholder="Nota para cocina"
                  onChange={(event) => updateCartItem(item.lineId, { notas: event.target.value })}
                />
              </article>
            ))}

            {order && !order.items.length && !cart.length && (
              <p className="empty">Toca un producto para comenzar la orden.</p>
            )}
            {order?.id && !order.items.length && !order.pagos.length && !cart.length && Number(order.total) === 0 && (
              <button className="secondary release-table" disabled={busy} onClick={releaseEmptyTable}>Liberar mesa vacía</button>
            )}
          </div>

          <footer className="order-footer">
            {cart.length > 0 && (
              <div className="total secondary-total">
                <span>Ronda nueva</span>
                <strong>{money(cartTotal)}</strong>
              </div>
            )}
            <div className="total">
              <span>Total guardado</span>
              <strong>{money(order?.total)}</strong>
            </div>
            {order && Number(order.total_pagado) > 0 && (
              <>
                <div className="total paid-total">
                  <span>Pagado</span>
                  <strong>{money(order.total_pagado)}</strong>
                </div>
                <div className="total balance-total">
                  <span>Saldo</span>
                  <strong>{money(order.saldo)}</strong>
                </div>
              </>
            )}
            <div className="order-actions">
              <button
                className="primary send-button"
                disabled={!order || busy || (!cart.length && !hasUnsentItems)}
                onClick={sendToKitchen}
              >
                {busy ? 'Procesando…' : 'Enviar a cocina'}
              </button>
              <button
                className="charge-button"
                onClick={openPayment}
                disabled={!order || busy || Number(order.saldo) <= 0 || cart.length > 0 || hasUnsentItems}
                title={cart.length || hasUnsentItems ? 'Envía primero los productos a cocina' : ''}
              >
                Cobrar {order && Number(order.saldo) > 0 ? money(order.saldo) : ''}
              </button>
            </div>
          </footer>
        </aside>
      </section>

      {paymentOpen && order && (
        <PaymentDialog
          order={order}
          busy={busy}
          money={money}
          onClose={() => setPaymentOpen(false)}
          onPay={registerPayment}
        />
      )}

      {modifierProduct && (
        <div className="dialog-backdrop" role="presentation">
          <section className="modifier-dialog" role="dialog" aria-modal="true" aria-labelledby="modifier-title">
            <header className="dialog-header">
              <div><p className="eyebrow">NUEVA LÍNEA</p><h2 id="modifier-title">{modifierProduct.nombre}</h2></div>
              <button className="icon-button" aria-label="Cerrar producto" onClick={() => setModifierProduct(null)}>×</button>
            </header>
            <div className="modifier-content">
              <p className="modifier-help">Elige las opciones disponibles para este producto o escribe una indicación para cocina.</p>
              {modifiers.filter((modifier) => modifier.producto_id === modifierProduct.id).length > 0 && (
                <div className="paid-modifier-options" aria-label="Opciones de este producto">
                  {modifiers.filter((modifier) => modifier.producto_id === modifierProduct.id).map((modifier) => {
                    const selected = modifierSelection.some((item) => item.id === modifier.id);
                    return <button type="button" className={selected ? 'selected' : ''} aria-pressed={selected} key={modifier.id} onClick={() => setModifierSelection((current) => selected ? current.filter((item) => item.id !== modifier.id) : [...current, modifier])}>
                      {modifier.nombre}{Number(modifier.precio_extra) > 0 ? ` · +${money(modifier.precio_extra)}` : ''}
                    </button>;
                  })}
                </div>
              )}
              <label className="modifier-input">Nota para cocina<textarea rows="3" maxLength="500" value={modifierNote} onChange={(event) => setModifierNote(event.target.value)} placeholder="Indicación especial para este producto" /></label>
              <div className="dialog-actions"><button type="button" className="secondary" onClick={() => setModifierProduct(null)}>Cancelar</button><button type="button" className="primary" onClick={confirmProduct}>Agregar · {money(Number(modifierProduct.precio) + modifierSelection.reduce((sum, modifier) => sum + Number(modifier.precio_extra), 0))}</button></div>
            </div>
          </section>
        </div>
      )}

      {receipt && (
        <PaymentReceipt receipt={receipt} money={money} onClose={() => setReceipt(null)} />
      )}

    </main>
  );
}

export default App;
