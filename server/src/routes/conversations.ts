import { Router, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errors.js';
import { authUserId, requireAuth } from '../middleware/auth.js';
import { Conversation, type ConversationDoc, type ConversationFields } from '../models/Conversation.js';
import { Message, type MessageFields } from '../models/Message.js';
import { Preset } from '../models/Preset.js';
import { KNOWN_MODEL_IDS } from '../providers/catalog.js';
import { getBuiltInPreset } from '../services/prompts.js';
import { badRequest, notFound } from '../utils/httpError.js';

// Every query is scoped to the token user. Another user's conversation is a
// 404, not a 403, so ids cannot be probed for existence.

const router = Router();
router.use(requireAuth);

export function serializeConversation(c: ConversationFields) {
  return {
    id: c._id.toString(),
    title: c.title,
    model: c.model,
    presetId: c.presetId,
    messageCount: c.messageCount,
    totalCostInr: c.totalCostInr,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function serializeMessage(m: MessageFields) {
  return {
    id: m._id.toString(),
    role: m.role,
    content: m.content,
    model: m.model,
    provider: m.provider,
    promptTokens: m.promptTokens,
    completionTokens: m.completionTokens,
    costInr: m.costInr,
    stopped: m.stopped,
    mode: m.mode,
    createdAt: m.createdAt,
  };
}

export async function findOwnConversation(
  userId: string,
  id: string,
): Promise<ConversationDoc> {
  if (!mongoose.isValidObjectId(id)) throw notFound('Conversation');
  const conversation = await Conversation.findOne({ _id: id, userId });
  if (!conversation) throw notFound('Conversation');
  return conversation;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = authUserId(req);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    let filter: Record<string, unknown> = { userId };
    if (q) {
      // Search titles and message content (case-insensitive substring).
      const pattern = new RegExp(escapeRegex(q), 'i');
      const messageConversationIds = await Message.distinct('conversationId', {
        userId,
        content: pattern,
      });
      filter = {
        userId,
        $or: [{ title: pattern }, { _id: { $in: messageConversationIds } }],
      };
    }
    const conversations = await Conversation.find(filter)
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean();
    res.json({
      conversations: conversations.map((c) => ({
        id: c._id.toString(),
        title: c.title,
        model: c.model,
        presetId: c.presetId,
        updatedAt: c.updatedAt,
        messageCount: c.messageCount,
        totalCostInr: c.totalCostInr,
      })),
    });
  }),
);

const createSchema = z.object({
  model: z.enum(KNOWN_MODEL_IDS).optional(),
  presetId: z.string().trim().min(1).max(100).nullable().optional(),
});

router.post(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = authUserId(req);
    const body = createSchema.parse(req.body ?? {});
    let presetId: string | null = body.presetId ?? null;
    let model: string = body.model ?? 'auto';
    if (presetId) {
      const builtIn = getBuiltInPreset(presetId);
      if (builtIn) {
        if (!body.model) model = builtIn.model;
      } else if (mongoose.isValidObjectId(presetId)) {
        const preset = await Preset.findOne({ _id: presetId, userId }).lean();
        if (!preset) throw badRequest('invalid_preset', 'Preset not found');
        if (!body.model) model = preset.model;
      } else {
        throw badRequest('invalid_preset', 'Preset not found');
      }
    }
    const conversation = await Conversation.create({
      userId,
      title: 'New chat',
      model,
      presetId,
      messageCount: 0,
      totalCostInr: 0,
    });
    res.status(201).json({ conversation: serializeConversation(conversation) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const conversation = await findOwnConversation(authUserId(req), req.params.id!);
    const messages = await Message.find({ conversationId: conversation._id })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    res.json({
      conversation: serializeConversation(conversation),
      messages: messages.map((m) => serializeMessage(m as MessageFields)),
    });
  }),
);

const patchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  model: z.enum(KNOWN_MODEL_IDS).optional(),
});

router.patch(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const conversation = await findOwnConversation(authUserId(req), req.params.id!);
    const body = patchSchema.parse(req.body ?? {});
    if (body.title !== undefined) conversation.title = body.title;
    if (body.model !== undefined) conversation.set('model', body.model);
    await conversation.save();
    res.json({ conversation: serializeConversation(conversation) });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const conversation = await findOwnConversation(authUserId(req), req.params.id!);
    await Message.deleteMany({ conversationId: conversation._id });
    await conversation.deleteOne();
    res.status(204).send();
  }),
);

export default router;
