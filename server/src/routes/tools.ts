import { Router, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { asyncHandler } from '../middleware/errors.js';
import { authUserId, requireAuth } from '../middleware/auth.js';
import { Analysis, type AnalysisFields } from '../models/Analysis.js';
import { collectStream, pickModel } from '../providers/index.js';
import { estimateCostInr } from '../services/cost.js';
import { buildResumeJdMessages } from '../services/prompts.js';
import {
  releaseReservation,
  reserveDailyBudget,
  settleReservation,
} from '../services/usage.js';
import { HttpError, notFound } from '../utils/httpError.js';

// Resume-vs-JD analyser. The provider is asked for ONLY JSON; parsing is
// defensive (fences stripped, outermost object extracted) and a parse
// failure still returns something useful: raw text as summary, score null.

const router = Router();
router.use(requireAuth);

function serializeAnalysis(a: AnalysisFields) {
  return {
    id: a._id.toString(),
    role: a.role,
    score: a.score,
    matchedSkills: a.matchedSkills,
    missingSkills: a.missingSkills,
    fixes: a.fixes,
    summary: a.summary,
    model: a.model,
    costInr: a.costInr,
    createdAt: a.createdAt,
  };
}

interface ParsedAnalysis {
  score: number | null;
  matchedSkills: string[];
  missingSkills: string[];
  fixes: string[];
  summary: string;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string').slice(0, 30);
}

export function parseAnalysisReply(raw: string): ParsedAnalysis {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
      const rawScore = typeof parsed.score === 'number' ? parsed.score : null;
      return {
        score: rawScore === null ? null : Math.min(100, Math.max(0, Math.round(rawScore))),
        matchedSkills: stringArray(parsed.matchedSkills),
        missingSkills: stringArray(parsed.missingSkills),
        fixes: stringArray(parsed.fixes),
        summary: typeof parsed.summary === 'string' ? parsed.summary : '',
      };
    } catch {
      // Fall through to the raw-summary shape below.
    }
  }
  return {
    score: null,
    matchedSkills: [],
    missingSkills: [],
    fixes: [],
    summary: cleaned.slice(0, 2_000),
  };
}

const resumeJdSchema = z.object({
  resumeText: z.string().trim().min(20, 'Paste a bit more of your resume').max(30_000),
  jobDescription: z.string().trim().min(20, 'Paste a bit more of the job description').max(30_000),
  role: z.string().trim().max(120).optional(),
});

router.post(
  '/resume-jd',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = authUserId(req);
    const body = resumeJdSchema.parse(req.body ?? {});
    const reservation = await reserveDailyBudget(userId);

    const { system, user } = buildResumeJdMessages(body);
    // Analysis quality matters more than speed, so route to the strong tier
    // (auto still never spends the rationed model).
    const pick = pickModel({ requested: 'auto', message: user, forceTier: 'strong' });

    let collected;
    try {
      collected = await collectStream({
        entry: pick.entry,
        routed: pick.routed,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.3,
      });
    } catch {
      await releaseReservation(userId, reservation);
      throw new HttpError(
        502,
        'provider_error',
        'The AI provider failed to respond. Please try again.',
      );
    }

    const parsed = parseAnalysisReply(collected.text);
    const costInr = estimateCostInr(
      collected.entry,
      collected.promptTokens,
      collected.completionTokens,
    );
    const analysis = await Analysis.create({
      userId,
      role: body.role ?? '',
      resumeText: body.resumeText,
      jobDescription: body.jobDescription,
      ...parsed,
      model: collected.entry.id,
      costInr,
    });
    await settleReservation(userId, reservation, {
      tokens: collected.promptTokens + collected.completionTokens,
      costInr,
    });
    res.json({ analysis: serializeAnalysis(analysis) });
  }),
);

router.get(
  '/resume-jd',
  asyncHandler(async (req: Request, res: Response) => {
    const analyses = await Analysis.find({ userId: authUserId(req) })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json({ analyses: analyses.map((a) => serializeAnalysis(a as AnalysisFields)) });
  }),
);

router.delete(
  '/resume-jd/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const id = req.params.id!;
    if (!mongoose.isValidObjectId(id)) throw notFound('Analysis');
    const deleted = await Analysis.findOneAndDelete({ _id: id, userId: authUserId(req) });
    if (!deleted) throw notFound('Analysis');
    res.status(204).send();
  }),
);

export default router;
