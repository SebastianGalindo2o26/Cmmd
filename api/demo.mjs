import { createDemoHandler } from '../server/demo-handler.mjs';
import { createPostgresDemoRepository } from '../server/demo-repository.mjs';

let repository;
export default createDemoHandler({ getRepository() {
  repository ??= createPostgresDemoRepository({ connectionString: process.env.DEMO_DATABASE_URL });
  return repository;
} });
