import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { isDemo, createDemoSocket } from '../../../shared/demo/client.js';

export function useSocket(handlers, { token, userId, onAuthRequired, enabled = true } = {}) {
  const handlersRef = useRef(handlers);
  const authRequiredRef = useRef(onAuthRequired);
  const [connected, setConnected] = useState(false);
  handlersRef.current = handlers;
  authRequiredRef.current = onAuthRequired;

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }
    const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
    const socket = isDemo ? createDemoSocket({ userId }) : io(socketUrl, {
      query: { tipo: 'tablet' },
      auth: token ? { token } : { usuario_id: userId },
    });

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (error) => {
      setConnected(false);
      if (error.message === 'auth_required' || error.message === 'role_forbidden') {
        authRequiredRef.current?.();
      }
    });
    for (const event of [
      'conexion_lista',
      'mesa_actualizada',
      'catalogo_actualizado',
      'orden_actualizada',
      'item_estado_cambiado',
      'pago_registrado',
      'orden_cerrada',
      'operacion_actualizada',
      'demo_actualizada',
      'notificacion_cocina',
      'notificacion_leida',
    ]) {
      socket.on(event, (payload) => handlersRef.current[event]?.(payload));
    }

    return () => socket.close();
  }, [token, userId, enabled]);

  return connected;
}
