import { Router, type Request, type Response } from 'express';
import { config } from '../config.js';
import { asyncHandler } from '../middleware/errors.js';
import { authUserId, requireAuth } from '../middleware/auth.js';
import { getTodayUsage, getUsageHistory } from '../services/usage.js';

const router = Router();
router.use(requireAuth);

router.get(
  '/today',
  asyncHandler(async (req: Request, res: Response) => {
    const today = await getTodayUsage(authUserId(req));
    res.json({
      date: today.date,
      tokens: today.tokens,
      requests: today.requests,
      costInr: today.costInr,
      tokenBudget: config.dailyTokenBudget(),
      requestBudget: config.dailyRequestBudget(),
    });
  }),
);

router.get(
  '/history',
  asyncHandler(async (req: Request, res: Response) => {
    const raw = Number.parseInt(String(req.query.days ?? '7'), 10);
    const days = Number.isFinite(raw) ? Math.min(90, Math.max(1, raw)) : 7;
    res.json({ days: await getUsageHistory(authUserId(req), days) });
  }),
);

export default router;
