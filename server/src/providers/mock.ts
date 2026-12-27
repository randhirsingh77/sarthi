import type { ProviderAdapter, ProviderEvent, StreamRequest } from './types.js';
import { approxTokens } from '../services/cost.js';

// Deterministic demo provider. It exists so the whole app — auth, chat
// streaming, presets, usage, the resume tool — works and is testable with
// zero API keys. Replies are canned but shaped like real answers, mention
// demo mode, and echo the topic so the UI feels alive.

const KNOWN_SKILLS = [
  'javascript', 'typescript', 'react', 'node.js', 'express', 'mongodb', 'sql',
  'mysql', 'postgresql', 'python', 'java', 'c++', 'html', 'css', 'git',
  'rest api', 'redux', 'next.js', 'tailwind', 'docker', 'aws', 'firebase',
  'data structures', 'algorithms', 'oop', 'dbms', 'operating systems',
  'computer networks', 'machine learning', 'communication', 'excel',
  'react native', 'testing', 'linux', 'graphql', 'redis', 'kubernetes',
];

function skillsIn(text: string): string[] {
  const lower = text.toLowerCase();
  // Word-ish boundaries so "java" does not match inside "javascript".
  return KNOWN_SKILLS.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(lower);
  });
}

const SKILL_DISPLAY: Record<string, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  mongodb: 'MongoDB',
  mysql: 'MySQL',
  postgresql: 'PostgreSQL',
  graphql: 'GraphQL',
  html: 'HTML',
  css: 'CSS',
  sql: 'SQL',
  aws: 'AWS',
  oop: 'OOP',
  dbms: 'DBMS',
  'rest api': 'REST API',
  'node.js': 'Node.js',
  'next.js': 'Next.js',
  'c++': 'C++',
};

function titleCase(skill: string): string {
  if (SKILL_DISPLAY[skill]) return SKILL_DISPLAY[skill];
  return skill
    .split(' ')
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ');
}

// When the prompt asks for resume-vs-JD JSON, answer with valid JSON built
// from a simple keyword match, so the tool page works end to end in demo.
function resumeJdJson(userText: string): string {
  const resumePart = userText.split(/JOB DESCRIPTION:/i)[0] ?? '';
  const jdPart = userText.split(/JOB DESCRIPTION:/i)[1] ?? userText;
  const resumeSkills = new Set(skillsIn(resumePart));
  const jdSkills = skillsIn(jdPart);
  const matched = jdSkills.filter((s) => resumeSkills.has(s)).map(titleCase);
  const missing = jdSkills.filter((s) => !resumeSkills.has(s)).map(titleCase);
  const score =
    jdSkills.length === 0 ? 50 : Math.round((matched.length / jdSkills.length) * 100);
  const fixes = missing.slice(0, 4).map(
    (s) => `Add a project or coursework line showing ${s}, or learn the basics and list it under skills.`,
  );
  if (fixes.length === 0) {
    fixes.push('Quantify your project impact with numbers (users, speed, marks, rank).');
  }
  fixes.push('Mirror the exact skill keywords from the job description in your skills section.');
  return JSON.stringify({
    score,
    matchedSkills: matched,
    missingSkills: missing,
    fixes,
    summary:
      `Demo analysis: your resume matches ${matched.length} of ${jdSkills.length} skills ` +
      `named in the job description. Add a free API key for a full AI review.`,
  });
}

function demoReply(req: StreamRequest): string {
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user');
  const userText = lastUser?.content ?? '';
  const systemText = req.messages.find((m) => m.role === 'system')?.content ?? '';

  // The resume tool demands ONLY JSON; honour that contract in demo mode too.
  if (/ONLY JSON/i.test(systemText) || /ONLY JSON/i.test(userText)) {
    return resumeJdJson(userText);
  }

  const topic = userText.replace(/\s+/g, ' ').trim().slice(0, 90) || 'your question';
  const hinglish = /hinglish/i.test(systemText);
  const interview = /mock interview/i.test(systemText);

  if (interview) {
    return [
      '**Demo mode** — this is a sample interview reply, not a real AI model. Add a free Gemini, Groq or OpenRouter key on the server to start a real mock interview.',
      '',
      `You said: "${topic}"`,
      '',
      '**Question 1:** Tell me about yourself and one project you are proud of. What was your role, and what did you learn?',
      '',
      'Answer in 4–5 lines. I will score it out of 10 and ask the next question. Say **"end interview"** any time for your final report.',
    ].join('\n');
  }

  if (hinglish) {
    return [
      '**Demo mode** hai ye — abhi koi real AI model connected nahi hai. Server par free Gemini, Groq ya OpenRouter key lagate hi asli jawab milne lagenge.',
      '',
      `Aapne poochha: "${topic}"`,
      '',
      'Samjhao style mein short mein samjhein toh:',
      '',
      '- Pehle topic ko chhote-chhote hisso mein todo.',
      '- Har hisse ko ek simple example se jodo.',
      '- Phir khud ko ek chhota sawaal poochh kar check karo ki samajh aaya ya nahi.',
      '',
      'Ye sirf demo jawab hai taaki aap app ka pura flow — chat, modes, presets, usage — bina key ke try kar sako.',
    ].join('\n');
  }

  return [
    '**Demo mode** — no AI provider key is configured on the server yet, so this is a sample reply from the built-in demo model. Add a free Gemini, Groq or OpenRouter key and real answers will stream here instead.',
    '',
    `You asked about: **"${topic}"**`,
    '',
    'Here is how a full answer would be structured:',
    '',
    '1. **Short answer first** — the one-line idea you can revise quickly.',
    '2. **Step-by-step explanation** — the concept broken into small parts with an example.',
    '3. **Exam / interview angle** — what to write for 5 marks vs 13 marks, or how to say it in an interview.',
    '4. **Quick check** — one practice question so you know you have understood it.',
    '',
    'Try the mode buttons under this message (5-mark, 13-mark, Simple, Hinglish, Samjhao), the presets, and the Resume vs JD tool — everything works in demo mode.',
  ].join('\n');
}

export const mockProvider: ProviderAdapter = {
  provider: 'mock',
  async *stream(req: StreamRequest): AsyncGenerator<ProviderEvent> {
    const reply = demoReply(req);
    // Stream in small word groups so the UI shows real token-by-token feel.
    const chunks = reply.match(/\S+\s*/g) ?? [reply];
    let sent = '';
    for (let i = 0; i < chunks.length; i += 4) {
      if (req.signal?.aborted) {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      }
      const text = chunks.slice(i, i + 4).join('');
      sent += text;
      yield { type: 'token', text };
      // Tiny pause so streaming is visible; keeps tests fast.
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    const promptText = req.messages.map((m) => m.content).join('\n');
    yield {
      type: 'usage',
      promptTokens: approxTokens(promptText),
      completionTokens: approxTokens(sent),
    };
  },
};
