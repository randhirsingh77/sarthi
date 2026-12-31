import { Router, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errors.js';
import { authUserId, requireAuth } from '../middleware/auth.js';
import type { ConversationDoc } from '../models/Conversation.js';
import { Message, type MessageFields } from '../models/Message.js';
import { Preset } from '../models/Preset.js';
import { KNOWN_MODEL_IDS, type CatalogEntry } from '../providers/catalog.js';
import { pickModel, streamWithFallback } from '../providers/index.js';
import { ProviderError, isAbortError, type ChatMessage } from '../providers/types.js';
import { approxTokens, estimateCostInr } from '../services/cost.js';
import { buildSystemPrompt, getBuiltInPreset } from '../services/prompts.js';
import { CHAT_MODES, truncateHistory, type ChatMode } from '../services/router.js';
import { deriveTitle } from '../services/title.js';
import {
  releaseReservation,
  reserveDailyBudget,
  settleReservation,
  type BudgetReservation,
} from '../services/usage.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { initSse, sendSseComment, sendSseEvent } from '../utils/sse.js';
import { findOwnConversation, serializeMessage } from './conversations.js';

// Chat streaming (SSE). Event order: meta (actual provider/model, sent once
// the first token is in hand so fallback is reported truthfully), then token
// events, then done with the saved message + today's usage. Failures after
// streaming starts arrive as an error event; budget failures are plain JSON
// 429 before the stream opens.

const router = Router();
router.use(requireAuth);

const modeSchema = z.enum(CHAT_MODES as [ChatMode, ...ChatMode[]]);
const modelSchema = z.enum(KNOWN_MODEL_IDS);

async function resolvePresetSystemPrompt(
  userId: string,
  presetId: string | null,
): Promise<string | null> {
  if (!presetId) return null;
  const builtIn = getBuiltInPreset(presetId);
  if (builtIn) return builtIn.systemPrompt;
  if (mongoose.isValidObjectId(presetId)) {
    const preset = await Preset.findOne({ _id: presetId, userId }).lean();
    return preset?.systemPrompt ?? null;
  }
  return null;
}

interface RunStreamOpts {
  req: Request;
  res: Response;
  userId: string;
  conversation: ConversationDoc;
  systemPrompt: string;
  history: ChatMessage[]; // without system message; ends with the user turn
  classifyMessage: string;
  requestedModel?: string;
  mode?: ChatMode | null;
  reservation: BudgetReservation;
}

async function runStream(opts: RunStreamOpts): Promise<void> {
  const { req, res, userId, conversation } = opts;
  const pick = pickModel({
    requested: opts.requestedModel ?? conversation.model,
    message: opts.classifyMessage,
    context: { mode: opts.mode ?? null, presetId: conversation.presetId },
  });

  const messagesFor = (entry: CatalogEntry): ChatMessage[] =>
    truncateHistory(
      [{ role: 'system', content: opts.systemPrompt }, ...opts.history],
      entry.contextBudget,
    );

  initSse(res);
  const heartbeat = setInterval(() => sendSseComment(res, 'heartbeat'), 15_000);
  const abort = new AbortController();
  let finished = false;
  let clientGone = false;
  res.on('close', () => {
    if (!finished) {
      // Client pressed Stop or closed the tab: abort the provider call and
      // keep whatever partial answer already arrived.
      clientGone = true;
      abort.abort();
    }
  });

  let text = '';
  let actualEntry: CatalogEntry = pick.entry;
  let usage: { promptTokens: number; completionTokens: number } | null = null;
  let streamError: unknown = null;

  try {
    for await (const event of streamWithFallback({
      entry: pick.entry,
      routed: pick.routed,
      messages: messagesFor,
      signal: abort.signal,
    })) {
      if (event.type === 'meta') {
        actualEntry = event.entry;
        sendSseEvent(res, 'meta', {
          provider: event.entry.provider,
          model: event.entry.id,
          modelLabel: event.entry.label,
          routed: event.routed,
          conversationId: conversation._id.toString(),
          title: conversation.title,
        });
      } else if (event.type === 'token') {
        text += event.text;
        sendSseEvent(res, 'token', { text: event.text });
      } else if (event.type === 'usage') {
        usage = event;
      }
    }
  } catch (err) {
    streamError = err;
  } finally {
    clearInterval(heartbeat);
  }

  const stopped = clientGone || streamError !== null;
  const shouldSave = text.length > 0 || streamError === null;

  if (shouldSave) {
    const promptTokens =
      usage?.promptTokens ??
      approxTokens(messagesFor(actualEntry).map((m) => m.content).join('\n'));
    const completionTokens = usage?.completionTokens ?? approxTokens(text);
    const costInr = estimateCostInr(actualEntry, promptTokens, completionTokens);
    const message = await Message.create({
      conversationId: conversation._id,
      userId,
      role: 'assistant',
      content: text,
      model: actualEntry.id,
      provider: actualEntry.provider,
      promptTokens,
      completionTokens,
      costInr,
      stopped,
      mode: opts.mode ?? null,
    });
    conversation.messageCount = await Message.countDocuments({
      conversationId: conversation._id,
    });
    conversation.totalCostInr =
      Math.round((conversation.totalCostInr + costInr) * 1_000_000) / 1_000_000;
    await conversation.save();
    const today = await settleReservation(userId, opts.reservation, {
      tokens: promptTokens + completionTokens,
      costInr,
    });

    if (!clientGone && streamError === null) {
      sendSseEvent(res, 'done', {
        message: serializeMessage(message),
        usage: {
          tokensToday: today.tokens,
          requestsToday: today.requests,
          costInrToday: today.costInr,
        },
      });
    }
  } else {
    // Nothing was generated, so the reserved request goes back; still keep
    // the message count honest (the user message may have been saved
    // before the provider failed).
    await releaseReservation(userId, opts.reservation);
    conversation.messageCount = await Message.countDocuments({
      conversationId: conversation._id,
    });
    await conversation.save();
  }

  if (streamError !== null && !clientGone && !isAbortError(streamError)) {
    const isQuota = streamError instanceof ProviderError && streamError.status === 429;
    sendSseEvent(res, 'error', {
      code: isQuota ? 'provider_quota' : 'provider_error',
      message: isQuota
        ? 'Free AI quota is exhausted right now. Please try again in a little while, or pick another model.'
        : 'The AI provider failed to respond. Please try again.',
    });
  }

  finished = true;
  if (!res.writableEnded) res.end();
  void req;
}

async function loadHistory(conversationId: mongoose.Types.ObjectId): Promise<MessageFields[]> {
  return Message.find({ conversationId })
    .sort({ createdAt: 1, _id: 1 })
    .lean() as unknown as Promise<MessageFields[]>;
}

const sendMessageSchema = z.object({
  content: z.string().trim().min(1, 'Message cannot be empty').max(32_000),
  model: modelSchema.optional(),
  mode: modeSchema.nullable().optional(),
});

router.post(
  '/:id/messages',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = authUserId(req);
    const conversation = await findOwnConversation(userId, req.params.id!);
    const body = sendMessageSchema.parse(req.body ?? {});
    // Reserve before saving anything: JSON 429 before SSE starts, and an
    // over-budget message is never left sitting in the conversation.
    const reservation = await reserveDailyBudget(userId);
    try {
      const existingCount = await Message.countDocuments({ conversationId: conversation._id });
      await Message.create({
        conversationId: conversation._id,
        userId,
        role: 'user',
        content: body.content,
        mode: body.mode ?? null,
      });
      if (existingCount === 0) {
        // Title derived locally — never burn a provider call on it.
        conversation.title = deriveTitle(body.content);
      }
      if (body.model) conversation.set('model', body.model);
      conversation.messageCount = existingCount + 1;
      await conversation.save();

      const history = (await loadHistory(conversation._id)).map((m) => ({
        role: m.role,
        content: m.content,
      })) as ChatMessage[];
      const presetPrompt = await resolvePresetSystemPrompt(userId, conversation.presetId);

      await runStream({
        req,
        res,
        userId,
        conversation,
        systemPrompt: buildSystemPrompt({ presetSystemPrompt: presetPrompt, mode: body.mode }),
        history,
        classifyMessage: body.content,
        requestedModel: body.model,
        mode: body.mode ?? null,
        reservation,
      });
    } catch (err) {
      // No-op once settled; otherwise the request never produced an answer.
      await releaseReservation(userId, reservation);
      throw err;
    }
  }),
);

const regenerateSchema = z.object({ model: modelSchema.optional() });

router.post(
  '/:id/regenerate',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = authUserId(req);
    const conversation = await findOwnConversation(userId, req.params.id!);
    const body = regenerateSchema.parse(req.body ?? {});

    const messages = await loadHistory(conversation._id);
    const lastUserIndex = messages.map((m) => m.role).lastIndexOf('user');
    if (lastUserIndex < 0) {
      throw badRequest('no_user_message', 'There is no user message to regenerate from');
    }
    // History ends at the last user message; the new answer is appended,
    // nothing is replaced.
    const history = messages.slice(0, lastUserIndex + 1).map((m) => ({
      role: m.role,
      content: m.content,
    })) as ChatMessage[];
    const lastUser = messages[lastUserIndex]!;
    const reservation = await reserveDailyBudget(userId);
    try {
      if (body.model) {
        conversation.set('model', body.model);
        await conversation.save();
      }
      const presetPrompt = await resolvePresetSystemPrompt(userId, conversation.presetId);

      await runStream({
        req,
        res,
        userId,
        conversation,
        systemPrompt: buildSystemPrompt({
          presetSystemPrompt: presetPrompt,
          mode: (lastUser.mode as ChatMode | null) ?? null,
        }),
        history,
        classifyMessage: lastUser.content,
        requestedModel: body.model,
        mode: (lastUser.mode as ChatMode | null) ?? null,
        reservation,
      });
    } catch (err) {
      await releaseReservation(userId, reservation);
      throw err;
    }
  }),
);

const transformSchema = z.object({
  messageId: z.string().min(1),
  mode: modeSchema,
});

router.post(
  '/:id/transform',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = authUserId(req);
    const conversation = await findOwnConversation(userId, req.params.id!);
    const body = transformSchema.parse(req.body ?? {});

    if (!mongoose.isValidObjectId(body.messageId)) throw notFound('Message');
    const target = await Message.findOne({
      _id: body.messageId,
      conversationId: conversation._id,
      userId,
    }).lean();
    if (!target) throw notFound('Message');
    if (target.role !== 'assistant') {
      throw badRequest('invalid_message', 'Only assistant messages can be transformed');
    }

    const reservation = await reserveDailyBudget(userId);
    try {
      const presetPrompt = await resolvePresetSystemPrompt(userId, conversation.presetId);
      await runStream({
        req,
        res,
        userId,
        conversation,
        systemPrompt: buildSystemPrompt({ presetSystemPrompt: presetPrompt, mode: body.mode }),
        history: [
          {
            role: 'user',
            content:
              'Rewrite the following answer in the requested style. Keep the same facts, ' +
              'do not mention that it is a rewrite, and output only the rewritten answer.\n\n' +
              `---\n${target.content}\n---`,
          },
        ],
        classifyMessage: target.content,
        mode: body.mode,
        reservation,
      });
    } catch (err) {
      await releaseReservation(userId, reservation);
      throw err;
    }
  }),
);

export default router;
