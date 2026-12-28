import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { configuredProviders, isDemoMode } from './providers/catalog.js';
import authRouter from './routes/auth.js';
import chatRouter from './routes/chat.js';
import conversationsRouter from './routes/conversations.js';
import modelsRouter from './routes/models.js';
import presetsRouter from './routes/presets.js';
import toolsRouter from './routes/tools.js';
import usageRouter from './routes/usage.js';

// App factory with no listen() and no DB connection, so tests can mount it
// directly with supertest against an in-memory MongoDB.
export function createApp(): Express {
  const app = express();
  // req.ip feeds the auth rate limiters; see config.trustProxy for why
  // this is a hop count and not blindly true.
  app.set('trust proxy', config.trustProxy());

  app.use(
    cors({
      origin: config.clientOrigin(),
      credentials: true, // refresh-token cookie must flow cross-origin in dev
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const health = (_req: Request, res: Response): void => {
    res.json({ ok: true, demoMode: isDemoMode(), providers: configuredProviders() });
  };
  app.get('/health', health);
  app.get('/api/health', health);

  app.use('/api/auth', authRouter);
  app.use('/api/conversations', conversationsRouter);
  // Chat routes are /conversations/:id/messages etc., mounted on the same
  // prefix; Express falls through to this router when the first has no match.
  app.use('/api/conversations', chatRouter);
  app.use('/api/presets', presetsRouter);
  app.use('/api/models', modelsRouter);
  app.use('/api/usage', usageRouter);
  app.use('/api/tools', toolsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
