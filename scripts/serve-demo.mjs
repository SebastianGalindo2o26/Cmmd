import express from 'express';
import { fileURLToPath } from 'node:url';

const app = express();
app.use(express.static(fileURLToPath(new URL('../demo-dist', import.meta.url))));
app.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => console.log(`Demo: http://127.0.0.1:${process.env.PORT ?? 4173}`));
