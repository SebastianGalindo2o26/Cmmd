import { bearerToken, verifyToken } from '../auth.js';
import { HttpError } from '../http.js';

export function operatorId(req, fallback) {
  const user = req.user ?? verifyToken(bearerToken(req));
  if (user && !['mesero', 'cajero', 'admin'].includes(user.rol)) {
    throw new HttpError(403, 'Tu rol no permite esta operación');
  }
  const id = Number(user?.sub ?? fallback);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Selecciona un usuario válido');
  return id;
}
