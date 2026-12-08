import express from 'express';
import { fileURLToPath } from 'node:url';
import { createDemoHandler } from '../server/demo-handler.mjs';
import { createMemoryDemoRepository, createPostgresDemoRepository } from '../server/demo-repository.mjs';

const app = express();
const repository = process.env.DEMO_DATABASE_URL
  ? createPostgresDemoRepository({ connectionString: process.env.DEMO_DATABASE_URL })
  : createMemoryDemoRepository();
app.all('/api/demo', createDemoHandler({ repository }));
app.use(express.static(fileURLToPath(new URL('../demo-dist', import.meta.url))));
app.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => {
  console.log(`Demo compartida: http://127.0.0.1:${process.env.PORT ?? 4173}`);
  if (!process.env.DEMO_DATABASE_URL) console.log('Preview local en memoria: los navegadores comparten datos mientras este proceso siga abierto.');
});
