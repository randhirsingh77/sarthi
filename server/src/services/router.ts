import type { Tier } from '../providers/catalog.js';
import type { ChatMessage } from '../providers/types.js';
import { approxTokens } from './cost.js';

// Smart routing heuristic for model = "auto". Deterministic and unit-tested:
// hard signals go to the strong tier, everything else stays on the fast tier
// so the tight free-tier quotas last the whole day. Auto never picks the
// rationed model — that is reserved for explicit user choice.

export type ChatMode = 'exam-5' | 'exam-13' | 'simple' | 'hinglish' | 'samjhao';
export const CHAT_MODES: ChatMode[] = ['exam-5', 'exam-13', 'simple', 'hinglish', 'samjhao'];

const CODING_KEYWORDS =
  /\b(code|coding|program|programming|function|debug|bug|algorithm|implement|compile|syntax|python|javascript|typescript|java|c\+\+|sql|regex|api|recursion|linked list|binary tree|stack|queue|sorting|complexity)\b/i;
const MATH_KEYWORDS =
  /\b(prove|proof|theorem|derivative|integral|differentiate|integrate|equation|matrix|probability|calculus|trigonometry|geometry proof)\b/i;

export interface RouteContext {
  mode?: ChatMode | null;
  presetId?: string | null;
}

export function classifyTier(message: string, context: RouteContext = {}): Tier {
  // Long-form exam answers and mock interviews need the stronger model.
  if (context.mode === 'exam-13') return 'strong';
  if (context.presetId === 'mock-interview') return 'strong';
  if (message.includes('```')) return 'strong';
  if (message.length > 1200) return 'strong';
  if (CODING_KEYWORDS.test(message)) return 'strong';
  if (MATH_KEYWORDS.test(message)) return 'strong';
  return 'fast';
}

// Trims history to a model's context budget (approx tokens = chars / 4).
// The system prompt and the latest user message are always kept; older
// messages are dropped first. This matters most for Groq, whose free tier
// caps at ~8K tokens per minute.
export function truncateHistory(messages: ChatMessage[], contextBudget: number): ChatMessage[] {
  if (messages.length === 0) return messages;
  const system = messages[0]?.role === 'system' ? messages[0] : null;
  const rest = system ? messages.slice(1) : [...messages];
  const latest = rest[rest.length - 1];
  if (!latest) return system ? [system] : [];

  let used = (system ? approxTokens(system.content) : 0) + approxTokens(latest.content);
  const kept: ChatMessage[] = [latest];
  for (let i = rest.length - 2; i >= 0; i -= 1) {
    const msg = rest[i]!;
    const cost = approxTokens(msg.content);
    if (used + cost > contextBudget) break;
    used += cost;
    kept.unshift(msg);
  }
  return system ? [system, ...kept] : kept;
}
