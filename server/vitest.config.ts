import { defineConfig } from 'vitest/config';

// Integration tests each boot an in-memory mongod; running files serially
// keeps that reliable on small machines. Timeouts are generous because
// bcrypt hashing and mongod startup are slow under load.
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
