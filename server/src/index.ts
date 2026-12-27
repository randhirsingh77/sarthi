import 'dotenv/config';
import { createApp } from './app.js';
import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { configuredProviders, isDemoMode } from './providers/catalog.js';

// Boot: connect DB (in-memory demo fallback when MONGODB_URI is empty), then
// listen. Everything works with zero env; warnings make the demo fallbacks
// impossible to miss in logs.
async function main(): Promise<void> {
  if (config.usingDevSecrets()) {
    console.warn(
      '[boot] WARNING: JWT_SECRET / JWT_REFRESH_SECRET not set — using dev-only secrets. Set real ones before deploying.',
    );
  }
  await connectDb();

  const app = createApp();
  const port = config.port();
  const server = app.listen(port, () => {
    const providers = configuredProviders();
    const active = Object.entries(providers)
      .filter(([, on]) => on)
      .map(([name]) => name);
    console.log(`[boot] Sarthi server listening on http://localhost:${port}`);
    console.log(
      isDemoMode()
        ? '[boot] DEMO MODE: no provider keys set, using the built-in mock provider.'
        : `[boot] Providers configured: ${active.join(', ')}`,
    );
  });

  const shutdown = (signal: string): void => {
    console.log(`[boot] ${signal} received, shutting down`);
    server.close(() => {
      void disconnectDb().then(() => process.exit(0));
    });
    // Do not hang forever on open SSE connections.
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[boot] failed to start', err);
  process.exit(1);
});
