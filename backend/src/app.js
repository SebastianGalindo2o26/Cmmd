import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { requireAuthIfEnabled, requireRoleIfEnabled } from './auth.js';
import { pool } from './db/connection.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { categoriasRouter } from './routes/categorias.js';
import { mesasRouter } from './routes/mesas.js';
import { ordenesRouter } from './routes/ordenes.js';
import { productosRouter } from './routes/productos.js';
import { reportesRouter } from './routes/reportes.js';
import { usuariosRouter } from './routes/usuarios.js';
import { authRouter } from './routes/auth.js';
import { modificadoresRouter } from './routes/modificadores.js';
import { operacionRouter } from './routes/operacion.js';
import { notificacionesRouter } from './routes/notificaciones.js';

export const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(config.uploadDir, { maxAge: '7d' }));

app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ estado: 'ok' });
});

app.use('/api/auth', authRouter);
app.use('/api/notificaciones', requireAuthIfEnabled, requireRoleIfEnabled('mesero', 'cajero', 'admin'), notificacionesRouter);
app.use('/api/operacion', requireAuthIfEnabled, operacionRouter);
app.use('/api/categorias', requireAuthIfEnabled, requireRoleIfEnabled('mesero', 'cajero', 'admin'), categoriasRouter);
app.use('/api/productos', requireAuthIfEnabled, requireRoleIfEnabled('mesero', 'cajero', 'admin'), productosRouter);
app.use('/api/modificadores', requireAuthIfEnabled, requireRoleIfEnabled('mesero', 'cajero', 'admin'), modificadoresRouter);
app.use('/api/mesas', requireAuthIfEnabled, requireRoleIfEnabled('mesero', 'cajero', 'admin'), mesasRouter);
app.use('/api/ordenes', requireAuthIfEnabled, requireRoleIfEnabled('mesero', 'cajero', 'cocina', 'admin'), ordenesRouter);
app.use('/api/reportes', requireAuthIfEnabled, requireRoleIfEnabled('cajero', 'admin'), reportesRouter);
app.use('/api/usuarios', requireAuthIfEnabled, requireRoleIfEnabled('admin'), usuariosRouter);

app.use(notFoundHandler);
app.use(errorHandler);
