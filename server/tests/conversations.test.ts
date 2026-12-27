import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  bearer,
  clearTestDb,
  parseSse,
  registerUser,
  startTestDb,
  stopTestDb,
  type TestUser,
} from './helpers.js';

const app = createApp();

beforeAll(startTestDb, 60_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);
afterEach(() => {
  delete process.env.DAILY_TOKEN_BUDGET;
  delete process.env.DAILY_REQUEST_BUDGET;
});

async function createConversation(user: TestUser, body: Record<string, unknown> = {}) {
  const res = await request(app)
    .post('/api/conversations')
    .set(bearer(user))
    .send(body)
    .expect(201);
  return res.body.conversation;
}

function sendMessage(user: TestUser, conversationId: string, body: Record<string, unknown>) {
  return request(app)
    .post(`/api/conversations/${conversationId}/messages`)
    .set(bearer(user))
    .send(body);
}

describe('conversations CRUD + ownership', () => {
  it('creates, lists, reads, renames and deletes a conversation', async () => {
    const user = await registerUser(app);
    const conversation = await createConversation(user);
    expect(conversation.title).toBe('New chat');
    expect(conversation.model).toBe('auto');

    const list = await request(app).get('/api/conversations').set(bearer(user)).expect(200);
    expect(list.body.conversations).toHaveLength(1);
    expect(list.body.conversations[0].id).toBe(conversation.id);

    const patched = await request(app)
      .patch(`/api/conversations/${conversation.id}`)
      .set(bearer(user))
      .send({ title: 'Physics notes', model: 'mock-demo' })
      .expect(200);
    expect(patched.body.conversation.title).toBe('Physics notes');
    expect(patched.body.conversation.model).toBe('mock-demo');

    const detail = await request(app)
      .get(`/api/conversations/${conversation.id}`)
      .set(bearer(user))
      .expect(200);
    expect(detail.body.messages).toEqual([]);

    await request(app)
      .delete(`/api/conversations/${conversation.id}`)
      .set(bearer(user))
      .expect(204);
    await request(app).get(`/api/conversations/${conversation.id}`).set(bearer(user)).expect(404);
  });

  it('requires auth', async () => {
    await request(app).get('/api/conversations').expect(401);
    await request(app).post('/api/conversations').send({}).expect(401);
  });

  it('user B cannot read, patch, delete or chat in user A conversation', async () => {
    const a = await registerUser(app);
    const b = await registerUser(app);
    const conversation = await createConversation(a);
    await sendMessage(a, conversation.id, { content: 'Secret topic for A' }).expect(200);

    await request(app).get(`/api/conversations/${conversation.id}`).set(bearer(b)).expect(404);
    await request(app)
      .patch(`/api/conversations/${conversation.id}`)
      .set(bearer(b))
      .send({ title: 'hacked' })
      .expect(404);
    await request(app)
      .delete(`/api/conversations/${conversation.id}`)
      .set(bearer(b))
      .expect(404);
    await sendMessage(b, conversation.id, { content: 'hello?' }).expect(404);

    const bList = await request(app).get('/api/conversations').set(bearer(b)).expect(200);
    expect(bList.body.conversations).toHaveLength(0);
  });

  it('search matches title and message content, case-insensitive', async () => {
    const user = await registerUser(app);
    const c1 = await createConversation(user);
    await sendMessage(user, c1.id, { content: 'Explain Photosynthesis simply' }).expect(200);
    const c2 = await createConversation(user);
    await sendMessage(user, c2.id, { content: 'What is gravity?' }).expect(200);

    const byContent = await request(app)
      .get('/api/conversations?q=photosynthesis')
      .set(bearer(user))
      .expect(200);
    expect(byContent.body.conversations.map((c: { id: string }) => c.id)).toEqual([c1.id]);

    const byTitle = await request(app)
      .get('/api/conversations?q=GRAVITY')
      .set(bearer(user))
      .expect(200);
    expect(byTitle.body.conversations.map((c: { id: string }) => c.id)).toEqual([c2.id]);

    const none = await request(app)
      .get('/api/conversations?q=zzzznotfound')
      .set(bearer(user))
      .expect(200);
    expect(none.body.conversations).toHaveLength(0);
  });
});

describe('chat SSE with mock provider', () => {
  it('streams meta/token/done, saves messages, sets title, records usage', async () => {
    const user = await registerUser(app);
    const conversation = await createConversation(user);

    const res = await sendMessage(user, conversation.id, {
      content: 'Explain the water cycle',
    }).expect(200);
    expect(res.headers['content-type']).toContain('text/event-stream');

    const events = parseSse(res.text);
    expect(events[0]?.event).toBe('meta');
    expect(events[0]?.data).toMatchObject({
      provider: 'mock',
      model: 'mock-demo',
      conversationId: conversation.id,
      title: 'Explain the water cycle',
    });
    const tokens = events.filter((e) => e.event === 'token');
    expect(tokens.length).toBeGreaterThan(1);
    const streamed = tokens.map((e) => e.data.text as string).join('');
    expect(streamed).toContain('Demo mode');
    expect(streamed).toContain('water cycle');

    const done = events[events.length - 1];
    expect(done?.event).toBe('done');
    const message = done?.data.message as Record<string, unknown>;
    expect(message.role).toBe('assistant');
    expect(message.content).toBe(streamed);
    expect(message.model).toBe('mock-demo');
    expect(message.provider).toBe('mock');
    expect(message.stopped).toBe(false);
    const usage = done?.data.usage as Record<string, number>;
    expect(usage.requestsToday).toBe(1);
    expect(usage.tokensToday).toBeGreaterThan(0);

    const detail = await request(app)
      .get(`/api/conversations/${conversation.id}`)
      .set(bearer(user))
      .expect(200);
    expect(detail.body.conversation.title).toBe('Explain the water cycle');
    expect(detail.body.conversation.messageCount).toBe(2);
    expect(detail.body.messages).toHaveLength(2);
    expect(detail.body.messages[0].role).toBe('user');
    expect(detail.body.messages[1].role).toBe('assistant');

    const usageToday = await request(app).get('/api/usage/today').set(bearer(user)).expect(200);
    expect(usageToday.body.requests).toBe(1);
    expect(usageToday.body.tokens).toBe(usage.tokensToday);
    expect(usageToday.body.tokenBudget).toBe(200_000);
    expect(usageToday.body.requestBudget).toBe(100);

    const history = await request(app)
      .get('/api/usage/history?days=7')
      .set(bearer(user))
      .expect(200);
    expect(history.body.days).toHaveLength(7);
    expect(history.body.days[6].requests).toBe(1);
  });

  it('explicit unavailable model falls back to mock and reports it in meta', async () => {
    const user = await registerUser(app);
    const conversation = await createConversation(user, { model: 'gemini-flash-lite' });
    const res = await sendMessage(user, conversation.id, { content: 'Hello there' }).expect(200);
    const events = parseSse(res.text);
    expect(events[0]?.data).toMatchObject({ provider: 'mock', model: 'mock-demo', routed: true });
  });

  it('regenerate appends a new assistant message without replacing', async () => {
    const user = await registerUser(app);
    const conversation = await createConversation(user);
    await sendMessage(user, conversation.id, { content: 'What is an atom?' }).expect(200);

    const res = await request(app)
      .post(`/api/conversations/${conversation.id}/regenerate`)
      .set(bearer(user))
      .send({})
      .expect(200);
    const events = parseSse(res.text);
    expect(events[events.length - 1]?.event).toBe('done');

    const detail = await request(app)
      .get(`/api/conversations/${conversation.id}`)
      .set(bearer(user))
      .expect(200);
    expect(detail.body.messages).toHaveLength(3);
    expect(detail.body.messages.map((m: { role: string }) => m.role)).toEqual([
      'user',
      'assistant',
      'assistant',
    ]);
  });

  it('transform rewrites an assistant message in a mode and appends it', async () => {
    const user = await registerUser(app);
    const conversation = await createConversation(user);
    const first = await sendMessage(user, conversation.id, {
      content: 'Explain gravity',
    }).expect(200);
    const done = parseSse(first.text).at(-1);
    const assistantId = (done?.data.message as Record<string, unknown>).id as string;

    const res = await request(app)
      .post(`/api/conversations/${conversation.id}/transform`)
      .set(bearer(user))
      .send({ messageId: assistantId, mode: 'hinglish' })
      .expect(200);
    const events = parseSse(res.text);
    const transformed = events.at(-1)?.data.message as Record<string, unknown>;
    expect(transformed.mode).toBe('hinglish');
    expect(transformed.id).not.toBe(assistantId);

    const detail = await request(app)
      .get(`/api/conversations/${conversation.id}`)
      .set(bearer(user))
      .expect(200);
    expect(detail.body.messages).toHaveLength(3);
  });

  it('mode on a normal message is stored on the reply', async () => {
    const user = await registerUser(app);
    const conversation = await createConversation(user);
    const res = await sendMessage(user, conversation.id, {
      content: 'Explain Newton laws',
      mode: 'exam-5',
    }).expect(200);
    const message = parseSse(res.text).at(-1)?.data.message as Record<string, unknown>;
    expect(message.mode).toBe('exam-5');
  });

  it('budget exceeded returns JSON 429 before SSE starts', async () => {
    process.env.DAILY_REQUEST_BUDGET = '1';
    const user = await registerUser(app);
    const conversation = await createConversation(user);
    await sendMessage(user, conversation.id, { content: 'First question' }).expect(200);

    const res = await sendMessage(user, conversation.id, { content: 'Second question' }).expect(
      429,
    );
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body.error.code).toBe('budget_exceeded');
  });

  it('rejects empty message and unknown model/mode', async () => {
    const user = await registerUser(app);
    const conversation = await createConversation(user);
    await sendMessage(user, conversation.id, { content: '   ' }).expect(400);
    await sendMessage(user, conversation.id, { content: 'hi', model: 'gpt-9000' }).expect(400);
    await sendMessage(user, conversation.id, { content: 'hi', mode: 'poem' }).expect(400);
  });
});
