import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  api,
  type Conversation,
  type Message,
  type Mode,
  type ModelInfo,
  type Preset,
  type StreamHandlers,
  type UsageToday,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import Sidebar from '../components/Sidebar';
import MessageView from '../components/MessageView';
import Composer from '../components/Composer';
import ModelPicker from '../components/ModelPicker';
import MockInterviewModal, { type MockInterviewSetup } from '../components/MockInterviewModal';
import { BrandMark, IconClose, IconMenu } from '../components/icons';

const SUGGESTIONS = [
  'Explain recursion with a simple real-life example',
  'Difference between a stack and a queue, as a 5-mark answer',
  'Make a 7-day revision plan for Class 12 Physics',
  'Photosynthesis samjhao, bilkul simple words mein',
];

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export default function Chat() {
  const { user, logout } = useAuth();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [models, setModels] = useState<ModelInfo[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [selectedModel, setSelectedModel] = useState('auto');
  const [presets, setPresets] = useState<Preset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [usage, setUsage] = useState<UsageToday | null>(null);

  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [streamModelLabel, setStreamModelLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mockOpen, setMockOpen] = useState(false);
  const [mockBusy, setMockBusy] = useState(false);
  const [newChatCounter, setNewChatCounter] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const searchRef = useRef('');
  const selectionRef = useRef(0);
  const sendingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const refreshConversations = useCallback(async () => {
    try {
      const { conversations: list } = await api.listConversations(searchRef.current);
      setConversations(list);
    } catch {
      // Keep the current list; the next successful refresh will fix it.
    }
  }, []);

  const refreshUsage = useCallback(async () => {
    try {
      setUsage(await api.usageToday());
    } catch {
      // Usage meter keeps its last value.
    }
  }, []);

  // Initial data: models, presets, usage. Conversation list loads via the
  // search effect below (which also handles the first load).
  useEffect(() => {
    let cancelled = false;
    api
      .models()
      .then(({ demoMode: demo, models: list }) => {
        if (cancelled) return;
        setDemoMode(demo);
        setModels(list);
      })
      .catch(() => undefined);
    api
      .presets()
      .then(({ presets: list }) => {
        if (!cancelled) setPresets(list);
      })
      .catch(() => undefined);
    void refreshUsage();
    return () => {
      cancelled = true;
    };
  }, [refreshUsage]);

  // Conversation list, debounced search (server searches titles + content).
  useEffect(() => {
    searchRef.current = search;
    const timer = window.setTimeout(
      () => {
        setListLoading(true);
        api
          .listConversations(search)
          .then(({ conversations: list }) => setConversations(list))
          .catch((err: unknown) => setError(errorMessage(err)))
          .finally(() => setListLoading(false));
      },
      search ? 300 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [search]);

  // Keep the latest message in view while streaming, unless the user has
  // scrolled up to read something earlier.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, streamingId]);

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  /** Re-sync messages from the server (after Stop, the server saves the
   *  partial reply; after an error, the server is the source of truth). */
  const syncConversation = useCallback(async (conversationId: string, delayMs = 0) => {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (activeIdRef.current !== conversationId) return;
    try {
      const { conversation, messages: serverMessages } = await api.getConversation(conversationId);
      if (activeIdRef.current !== conversationId) return;
      setActiveConversation(conversation);
      setMessages((local) =>
        // Never let a raced sync erase a longer local partial reply.
        serverMessages.length >= local.length ? serverMessages : local,
      );
    } catch {
      // Keep local state.
    }
  }, []);

  /**
   * Runs one streaming reply: appends a placeholder assistant message,
   * fills it token by token, and swaps in the saved message on `done`.
   */
  const runStream = useCallback(
    async (
      conversationId: string,
      start: (handlers: StreamHandlers, signal: AbortSignal) => Promise<void>,
      mode: Mode | null = null,
    ) => {
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const controller = new AbortController();
      abortRef.current = controller;
      stickToBottomRef.current = true;
      setError(null);
      setStreamModelLabel(null);
      setStreamingId(tempId);
      setMessages((prev) => [
        ...prev,
        {
          id: tempId,
          role: 'assistant',
          content: '',
          mode,
          createdAt: new Date().toISOString(),
        },
      ]);

      let partial = '';
      const handlers: StreamHandlers = {
        onMeta: (meta) => {
          setStreamModelLabel(meta.modelLabel);
          if (meta.title) {
            setConversations((prev) =>
              prev.map((c) => (c.id === conversationId ? { ...c, title: meta.title } : c)),
            );
            setActiveConversation((prev) =>
              prev && prev.id === conversationId ? { ...prev, title: meta.title } : prev,
            );
          }
        },
        onToken: (text) => {
          partial += text;
          setMessages((prev) =>
            prev.map((m) => (m.id === tempId ? { ...m, content: partial } : m)),
          );
        },
        onDone: (done) => {
          setMessages((prev) => prev.map((m) => (m.id === tempId ? done.message : m)));
          setUsage((prev) =>
            prev
              ? {
                  ...prev,
                  tokens: done.usage.tokensToday,
                  requests: done.usage.requestsToday,
                  costInr: done.usage.costInrToday,
                }
              : prev,
          );
          void refreshConversations();
          void refreshUsage();
        },
        onError: (streamError) => {
          setError(streamError.message);
          setMessages((prev) =>
            partial
              ? prev.map((m) => (m.id === tempId ? { ...m, stopped: true } : m))
              : prev.filter((m) => m.id !== tempId),
          );
          void refreshConversations();
        },
      };

      try {
        await start(handlers, controller.signal);
      } catch (err) {
        if (isAbort(err)) {
          // User pressed Stop: keep whatever arrived, marked stopped.
          // The server saves the same partial; sync to get its real id
          // so mode buttons work on it.
          setMessages((prev) =>
            partial
              ? prev.map((m) => (m.id === tempId ? { ...m, stopped: true } : m))
              : prev.filter((m) => m.id !== tempId),
          );
          void syncConversation(conversationId, 700);
          void refreshConversations();
        } else {
          // Pre-stream failure (e.g. 429 budget) arrives as JSON.
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
          setError(errorMessage(err));
          void syncConversation(conversationId);
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setStreamingId(null);
        setStreamModelLabel(null);
      }
    },
    [refreshConversations, refreshUsage, syncConversation],
  );

  /** Appends the user message locally and streams the reply. */
  const sendInto = useCallback(
    async (conversationId: string, content: string, mode: Mode | null) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `temp-user-${Date.now()}`,
          role: 'user',
          content,
          createdAt: new Date().toISOString(),
        },
      ]);
      await runStream(
        conversationId,
        (handlers, signal) => api.sendMessage(conversationId, content, selectedModel, mode, handlers, signal),
        mode,
      );
    },
    [runStream, selectedModel],
  );

  const handleSend = useCallback(
    async (content: string, mode: Mode | null) => {
      if (streamingId || sendingRef.current) return;
      sendingRef.current = true;
      try {
        let conversationId = activeIdRef.current;
        if (!conversationId) {
          const { conversation } = await api.createConversation(
            selectedModel,
            selectedPresetId || undefined,
          );
          conversationId = conversation.id;
          setActiveId(conversation.id);
          activeIdRef.current = conversation.id;
          setActiveConversation(conversation);
          setConversations((prev) => [conversation, ...prev]);
        }
        await sendInto(conversationId, content, mode);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        sendingRef.current = false;
      }
    },
    [streamingId, selectedModel, selectedPresetId, sendInto],
  );

  const handleNewChat = useCallback(() => {
    stopStreaming();
    selectionRef.current += 1;
    setActiveId(null);
    activeIdRef.current = null;
    setActiveConversation(null);
    setMessages([]);
    setSelectedPresetId('');
    setError(null);
    setSidebarOpen(false);
    setNewChatCounter((n) => n + 1);
  }, [stopStreaming]);

  const handleSelect = useCallback(
    async (id: string) => {
      if (id === activeIdRef.current) {
        setSidebarOpen(false);
        return;
      }
      stopStreaming();
      const selection = ++selectionRef.current;
      setActiveId(id);
      activeIdRef.current = id;
      setMessages([]);
      setMessagesLoading(true);
      setError(null);
      setSidebarOpen(false);
      stickToBottomRef.current = true;
      try {
        const { conversation, messages: loaded } = await api.getConversation(id);
        if (selectionRef.current !== selection) return;
        setActiveConversation(conversation);
        setMessages(loaded);
        if (conversation.model) setSelectedModel(conversation.model);
      } catch (err) {
        if (selectionRef.current !== selection) return;
        setError(errorMessage(err));
      } finally {
        if (selectionRef.current === selection) setMessagesLoading(false);
      }
    },
    [stopStreaming],
  );

  const handleRename = useCallback(
    async (id: string, title: string) => {
      setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
      setActiveConversation((prev) => (prev && prev.id === id ? { ...prev, title } : prev));
      try {
        await api.renameConversation(id, title);
      } catch (err) {
        setError(errorMessage(err));
        void refreshConversations();
      }
    },
    [refreshConversations],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      // Stop any in-flight reply first so it cannot save into a
      // conversation that is being deleted.
      if (activeIdRef.current === id) stopStreaming();
      try {
        await api.deleteConversation(id);
        setConversations((prev) => prev.filter((c) => c.id !== id));
        if (activeIdRef.current === id) handleNewChat();
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [handleNewChat, stopStreaming],
  );

  const handleModelChange = useCallback(
    (modelId: string) => {
      setSelectedModel(modelId);
      const conversationId = activeIdRef.current;
      if (conversationId) {
        setConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, model: modelId } : c)),
        );
        setActiveConversation((prev) =>
          prev && prev.id === conversationId ? { ...prev, model: modelId } : prev,
        );
        // Persist the choice on the conversation; the model is also sent
        // with each message, so a failed PATCH is not fatal.
        api.setConversationModel(conversationId, modelId).catch(() => undefined);
      }
    },
    [],
  );

  const handlePresetSelect = useCallback(
    (preset: Preset | null) => {
      setSelectedPresetId(preset?.id ?? '');
      // A preset may suggest a model; honour it when that model is usable.
      if (preset?.model) {
        const usable =
          preset.model === 'auto' || models.some((m) => m.id === preset.model && m.available);
        if (usable) setSelectedModel(preset.model);
      }
    },
    [models],
  );

  const handleRegenerate = useCallback(() => {
    const conversationId = activeIdRef.current;
    if (!conversationId || streamingId) return;
    void runStream(conversationId, (handlers, signal) =>
      api.regenerate(conversationId, selectedModel, handlers, signal),
    );
  }, [runStream, selectedModel, streamingId]);

  const handleTransform = useCallback(
    (messageId: string, mode: Mode) => {
      const conversationId = activeIdRef.current;
      if (!conversationId || streamingId) return;
      void runStream(
        conversationId,
        (handlers, signal) => api.transform(conversationId, messageId, mode, handlers, signal),
        mode,
      );
    },
    [runStream, streamingId],
  );

  const handleMockInterviewStart = useCallback(
    async (setup: MockInterviewSetup) => {
      const preset = presets.find(
        (p) => p.name.toLowerCase().includes('mock interview') || p.id.toLowerCase().includes('mock'),
      );
      if (!preset) {
        setMockOpen(false);
        setError('The Mock Interview preset could not be loaded. Please refresh and try again.');
        return;
      }
      setMockBusy(true);
      try {
        stopStreaming();
        const { conversation } = await api.createConversation(selectedModel, preset.id);
        setActiveId(conversation.id);
        activeIdRef.current = conversation.id;
        setActiveConversation(conversation);
        setConversations((prev) => [conversation, ...prev]);
        setMessages([]);
        setSelectedPresetId('');
        setMockOpen(false);
        setSidebarOpen(false);
        const setupMessage =
          `I want a mock interview for a ${setup.role} role at a ${setup.companyType}. ` +
          `My experience level is ${setup.experience}. ` +
          'Please start with the first question, ask one question at a time, and score each of ' +
          'my answers out of 10 with feedback. When I say "end interview", give me a final report.';
        await sendInto(conversation.id, setupMessage, null);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setMockBusy(false);
      }
    },
    [presets, selectedModel, sendInto, stopStreaming],
  );

  if (!user) return null; // ProtectedRoute guarantees a user; this narrows the type.

  const activePreset = activeConversation?.presetId
    ? presets.find((p) => p.id === activeConversation.presetId)
    : selectedPresetId
      ? presets.find((p) => p.id === selectedPresetId)
      : undefined;
  const isMockInterview = activePreset?.name.toLowerCase().includes('mock interview');
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const hasUserMessage = messages.some((m) => m.role === 'user');
  const headerTitle = activeConversation?.title || (activeId ? 'Chat' : 'New chat');

  return (
    <div className="chat-layout">
      <Sidebar
        conversations={conversations}
        activeId={activeId}
        search={search}
        loading={listLoading}
        usage={usage}
        user={user}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onSearchChange={setSearch}
        onNewChat={handleNewChat}
        onSelect={(id) => void handleSelect(id)}
        onRename={(id, title) => void handleRename(id, title)}
        onDelete={(id) => void handleDelete(id)}
        onMockInterview={() => {
          setSidebarOpen(false);
          setMockOpen(true);
        }}
        onLogout={() => void logout()}
      />

      <section className="chat-main">
        <header className="chat-header">
          <button
            type="button"
            className="icon-btn menu-btn"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open sidebar"
          >
            <IconMenu />
          </button>
          <div className="chat-title-block">
            <h1 className="chat-title" title={headerTitle}>
              {headerTitle}
            </h1>
            {activePreset && <span className="preset-chip">{activePreset.name}</span>}
          </div>
          <ModelPicker
            models={models}
            value={selectedModel}
            demoMode={demoMode}
            onChange={handleModelChange}
          />
        </header>

        <div
          className="messages-scroll"
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
          }}
        >
          <div className="messages-column">
            {messagesLoading && <div className="messages-loading">Loading conversation…</div>}

            {!messagesLoading && messages.length === 0 && (
              <div className="empty-state">
                <BrandMark size={56} />
                <h2>Namaste, {user.name.split(' ')[0]}. What shall we work on?</h2>
                <p>
                  Ask a study doubt, get an exam-ready answer, or practise for placements.
                  Pick a preset to shape how Sarthi replies.
                </p>

                {!activeId && presets.length > 0 && (
                  <div className="preset-grid" role="group" aria-label="Choose a preset for this chat">
                    <button
                      type="button"
                      className={`preset-card${selectedPresetId === '' ? ' selected' : ''}`}
                      onClick={() => handlePresetSelect(null)}
                    >
                      <span className="preset-card-name">General</span>
                      <span className="preset-card-desc">No preset — a plain, helpful chat.</span>
                    </button>
                    {presets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`preset-card${selectedPresetId === preset.id ? ' selected' : ''}`}
                        onClick={() => handlePresetSelect(preset)}
                      >
                        <span className="preset-card-name">{preset.name}</span>
                        {preset.description && (
                          <span className="preset-card-desc">{preset.description}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                <div className="suggestion-row">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      className="suggestion-chip"
                      disabled={!!streamingId}
                      onClick={() => void handleSend(suggestion, null)}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) => (
              <MessageView
                key={message.id}
                message={message}
                streaming={message.id === streamingId}
                streamingModelLabel={message.id === streamingId ? streamModelLabel : null}
                actionsDisabled={!!streamingId}
                showRegenerate={message.id === lastAssistantId && hasUserMessage}
                onTransform={handleTransform}
                onRegenerate={handleRegenerate}
              />
            ))}
          </div>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="icon-btn small" onClick={() => setError(null)} aria-label="Dismiss error">
              <IconClose size={15} />
            </button>
          </div>
        )}

        <Composer
          streaming={!!streamingId}
          focusKey={`${activeId ?? 'new'}-${newChatCounter}`}
          placeholder={
            isMockInterview
              ? 'Type your answer… (say "end interview" for the final report)'
              : undefined
          }
          onSend={(content, mode) => void handleSend(content, mode)}
          onStop={stopStreaming}
        />
      </section>

      <MockInterviewModal
        open={mockOpen}
        busy={mockBusy}
        onClose={() => setMockOpen(false)}
        onStart={(setup) => void handleMockInterviewStart(setup)}
      />
    </div>
  );
}
