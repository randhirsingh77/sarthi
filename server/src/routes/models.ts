import { Router, type Request, type Response } from 'express';
import { getCatalog, isDemoMode, isEntryAvailable } from '../providers/catalog.js';

// Public: the client needs the model list (and demo-mode flag) before login
// to render the picker and banner. Availability reflects configured keys;
// key values are never exposed.
const router = Router();

router.get('/', (_req: Request, res: Response) => {
  res.json({
    demoMode: isDemoMode(),
    models: getCatalog().map((entry) => ({
      id: entry.id,
      label: entry.label,
      provider: entry.provider,
      tier: entry.tier,
      available: isEntryAvailable(entry),
      rationed: Boolean(entry.rationed),
      priceInrPer1M: entry.priceInrPer1M,
    })),
  });
});

export default router;
