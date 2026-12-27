import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { bearer, clearTestDb, parseSse, registerUser, startTestDb, stopTestDb } from './helpers.js';

const app = createApp();

beforeAll(startTestDb, 60_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

describe('presets', () => {
  it('lists built-ins plus own presets', async () => {
    const user = await registerUser(app);
    const res = await request(app).get('/api/presets').set(bearer(user)).expect(200);
    const names = res.body.presets.map((p: { name: string }) => p.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'Study Tutor',
        'Exam Prep',
        'Mock Interview',
        'Hinglish Dost',
        'Code Mentor',
        'Placement Prep',
      ]),
    );
    const mockInterview = res.body.presets.find(
      (p: { id: string }) => p.id === 'mock-interview',
    );
    expect(mockInterview.builtIn).toBe(true);
    expect(mockInterview.systemPrompt).toContain('ONE question at a time');
    expect(mockInterview.systemPrompt).toContain('end interview');
  });

  it('creates, patches and deletes own preset; other users do not see it', async () => {
    const user = await registerUser(app);
    const other = await registerUser(app);
    const created = await request(app)
      .post('/api/presets')
      .set(bearer(user))
      .send({ name: 'My Tutor', description: 'mine', systemPrompt: 'Be brief.' })
      .expect(201);
    expect(created.body.preset.builtIn).toBe(false);
    const id = created.body.preset.id;

    const mine = await request(app).get('/api/presets').set(bearer(user)).expect(200);
    expect(mine.body.presets.some((p: { id: string }) => p.id === id)).toBe(true);
    const theirs = await request(app).get('/api/presets').set(bearer(other)).expect(200);
    expect(theirs.body.presets.some((p: { id: string }) => p.id === id)).toBe(false);

    const patched = await request(app)
      .patch(`/api/presets/${id}`)
      .set(bearer(user))
      .send({ name: 'My Tutor v2' })
      .expect(200);
    expect(patched.body.preset.name).toBe('My Tutor v2');

    await request(app).patch(`/api/presets/${id}`).set(bearer(other)).send({ name: 'x' }).expect(404);
    await request(app).delete(`/api/presets/${id}`).set(bearer(other)).expect(404);
    await request(app).delete(`/api/presets/${id}`).set(bearer(user)).expect(204);
  });

  it('built-in presets are immutable (403)', async () => {
    const user = await registerUser(app);
    const patch = await request(app)
      .patch('/api/presets/study-tutor')
      .set(bearer(user))
      .send({ name: 'Hacked' })
      .expect(403);
    expect(patch.body.error.code).toBe('built_in_preset');
    await request(app).delete('/api/presets/study-tutor').set(bearer(user)).expect(403);
  });

  it('conversation with mock-interview preset streams an interview reply', async () => {
    const user = await registerUser(app);
    const created = await request(app)
      .post('/api/conversations')
      .set(bearer(user))
      .send({ presetId: 'mock-interview' })
      .expect(201);
    const res = await request(app)
      .post(`/api/conversations/${created.body.conversation.id}/messages`)
      .set(bearer(user))
      .send({ content: 'Start my interview for a React developer role' })
      .expect(200);
    const text = parseSse(res.text)
      .filter((e) => e.event === 'token')
      .map((e) => e.data.text as string)
      .join('');
    expect(text).toContain('Question 1');
  });
});

describe('models + health', () => {
  it('GET /health reports demo mode and provider flags', async () => {
    const res = await request(app).get('/health').expect(200);
    expect(res.body).toEqual({
      ok: true,
      demoMode: true,
      providers: { gemini: false, groq: false, openrouter: false },
    });
    await request(app).get('/api/health').expect(200);
  });

  it('GET /models lists auto first with availability and prices', async () => {
    const res = await request(app).get('/api/models').expect(200);
    expect(res.body.demoMode).toBe(true);
    expect(res.body.models[0]).toMatchObject({ id: 'auto', label: 'Auto (smart routing)' });
    const mock = res.body.models.find((m: { id: string }) => m.id === 'mock-demo');
    expect(mock.available).toBe(true);
    const gemini = res.body.models.find((m: { id: string }) => m.id === 'gemini-flash-lite');
    expect(gemini.available).toBe(false);
    expect(gemini.priceInrPer1M).toEqual({ input: 9.5, output: 38 });
    const helium = res.body.models.find((m: { id: string }) => m.id === 'gemini-helium');
    expect(helium.rationed).toBe(true);
    expect(helium.tier).toBe('strong');
  });
});

describe('resume-jd tool with mock provider', () => {
  const resumeText =
    'Randhir — B.Tech CSE. Skills: JavaScript, React, Node.js, Express, MongoDB, Git. ' +
    'Built a food delivery app with React and Express. Internship in web development.';
  const jobDescription =
    'We need a MERN developer with JavaScript, React, Node.js, Express, MongoDB, SQL and Docker. ' +
    'Good communication skills required.';

  it('returns parsed JSON analysis, saves it, counts usage', async () => {
    const user = await registerUser(app);
    const res = await request(app)
      .post('/api/tools/resume-jd')
      .set(bearer(user))
      .send({ resumeText, jobDescription, role: 'MERN Developer' })
      .expect(200);
    const analysis = res.body.analysis;
    expect(analysis.role).toBe('MERN Developer');
    expect(typeof analysis.score).toBe('number');
    expect(analysis.score).toBeGreaterThan(0);
    expect(analysis.score).toBeLessThanOrEqual(100);
    expect(analysis.matchedSkills).toEqual(expect.arrayContaining(['React', 'MongoDB']));
    expect(analysis.missingSkills).toEqual(expect.arrayContaining(['SQL', 'Docker']));
    expect(analysis.fixes.length).toBeGreaterThan(0);
    expect(analysis.summary).toBeTruthy();
    expect(analysis.model).toBe('mock-demo');

    const list = await request(app).get('/api/tools/resume-jd').set(bearer(user)).expect(200);
    expect(list.body.analyses).toHaveLength(1);
    expect(list.body.analyses[0].id).toBe(analysis.id);

    const usage = await request(app).get('/api/usage/today').set(bearer(user)).expect(200);
    expect(usage.body.requests).toBe(1);

    await request(app)
      .delete(`/api/tools/resume-jd/${analysis.id}`)
      .set(bearer(user))
      .expect(204);
    const after = await request(app).get('/api/tools/resume-jd').set(bearer(user)).expect(200);
    expect(after.body.analyses).toHaveLength(0);
  });

  it('requires auth and validates input; other users cannot delete', async () => {
    const user = await registerUser(app);
    const other = await registerUser(app);
    await request(app)
      .post('/api/tools/resume-jd')
      .send({ resumeText, jobDescription })
      .expect(401);
    await request(app)
      .post('/api/tools/resume-jd')
      .set(bearer(user))
      .send({ resumeText: 'short', jobDescription })
      .expect(400);

    const res = await request(app)
      .post('/api/tools/resume-jd')
      .set(bearer(user))
      .send({ resumeText, jobDescription })
      .expect(200);
    await request(app)
      .delete(`/api/tools/resume-jd/${res.body.analysis.id}`)
      .set(bearer(other))
      .expect(404);
  });
});
