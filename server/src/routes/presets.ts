import { Router, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errors.js';
import { authUserId, requireAuth } from '../middleware/auth.js';
import { Preset, type PresetDoc, type PresetFields } from '../models/Preset.js';
import { KNOWN_MODEL_IDS } from '../providers/catalog.js';
import { BUILT_IN_PRESETS, getBuiltInPreset } from '../services/prompts.js';
import { forbidden, notFound } from '../utils/httpError.js';

// Built-in presets are code, not documents: everyone sees them, nobody can
// edit or delete them (403). User presets are private to their owner.

const router = Router();
router.use(requireAuth);

function serializePreset(p: PresetFields) {
  return {
    id: p._id.toString(),
    name: p.name,
    description: p.description,
    systemPrompt: p.systemPrompt,
    model: p.model,
    builtIn: false,
  };
}

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const own = await Preset.find({ userId: authUserId(req) }).sort({ createdAt: 1 }).lean();
    res.json({
      presets: [
        ...BUILT_IN_PRESETS.map((p) => ({ ...p })),
        ...own.map((p) => serializePreset(p as PresetFields)),
      ],
    });
  }),
);

const createSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  description: z.string().trim().max(300).optional(),
  systemPrompt: z.string().trim().min(1, 'System prompt is required').max(8_000),
  model: z.enum(KNOWN_MODEL_IDS).optional(),
});

router.post(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const body = createSchema.parse(req.body ?? {});
    const preset = await Preset.create({
      userId: authUserId(req),
      name: body.name,
      description: body.description ?? '',
      systemPrompt: body.systemPrompt,
      model: body.model ?? 'auto',
    });
    res.status(201).json({ preset: serializePreset(preset) });
  }),
);

const patchSchema = createSchema.partial();

async function findOwnPreset(userId: string, id: string): Promise<PresetDoc> {
  if (getBuiltInPreset(id)) {
    throw forbidden('built_in_preset', 'Built-in presets cannot be modified');
  }
  if (!mongoose.isValidObjectId(id)) throw notFound('Preset');
  const preset = await Preset.findOne({ _id: id, userId });
  if (!preset) throw notFound('Preset');
  return preset;
}

router.patch(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const preset = await findOwnPreset(authUserId(req), req.params.id!);
    const body = patchSchema.parse(req.body ?? {});
    if (body.name !== undefined) preset.name = body.name;
    if (body.description !== undefined) preset.description = body.description;
    if (body.systemPrompt !== undefined) preset.systemPrompt = body.systemPrompt;
    if (body.model !== undefined) preset.set('model', body.model);
    await preset.save();
    res.json({ preset: serializePreset(preset) });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const preset = await findOwnPreset(authUserId(req), req.params.id!);
    await preset.deleteOne();
    res.status(204).send();
  }),
);

export default router;
