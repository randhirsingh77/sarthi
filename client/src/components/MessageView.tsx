import { memo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MODES, type Message, type Mode } from '../api/client';
import { formatCount, formatInr } from '../utils/format';
import { BrandMark, IconCheck, IconCopy, IconRefresh } from './icons';

interface Props {
  message: Message;
  /** True while this assistant message is still streaming in. */
  streaming?: boolean;
  /** Model label from the stream meta event, shown before `done` lands. */
  streamingModelLabel?: string | null;
  /** Disable transform/regenerate while any stream is running. */
  actionsDisabled?: boolean;
  showRegenerate?: boolean;
  onTransform?: (messageId: string, mode: Mode) => void;
  onRegenerate?: () => void;
}

function modeLabel(mode: Mode | null | undefined): string | null {
  if (!mode) return null;
  return MODES.find((m) => m.id === mode)?.label ?? mode;
}

/** One chat message. Assistant replies render as markdown (react-markdown
 *  + remark-gfm, raw HTML is never rendered); user messages stay plain
 *  text so exactly what was typed is what shows. */
function MessageView({
  message,
  streaming,
  streamingModelLabel,
  actionsDisabled,
  showRegenerate,
  onTransform,
  onRegenerate,
}: Props) {
  const [copied, setCopied] = useState(false);
  const isAssistant = message.role === 'assistant';
  const label = modeLabel(message.mode);
  const tokens = (message.promptTokens ?? 0) + (message.completionTokens ?? 0);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard can be unavailable (permissions/insecure context);
      // failing silently is better than an error banner for a copy.
    }
  }

  if (!isAssistant) {
    return (
      <div className="message-row user">
        <div className="message-bubble user-bubble">
          <div className="message-plain">{message.content}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="message-row assistant">
      <div className="message-avatar" aria-hidden="true">
        <BrandMark size={28} />
      </div>
      <div className="message-body">
        <div className="message-meta">
          <span className="message-author">Sarthi</span>
          {(streamingModelLabel || message.model) && (
            <span className="message-model">{streamingModelLabel || message.model}</span>
          )}
          {label && <span className="mode-chip">{label}</span>}
          {message.stopped && <span className="stopped-chip">Stopped</span>}
          {!streaming && tokens > 0 && (
            <span className="message-usage" title="Prompt + completion tokens, and estimated cost">
              {formatCount(tokens)} tokens · {formatInr(message.costInr)}
            </span>
          )}
        </div>

        <div className="markdown">
          {message.content ? (
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ href, children }) => (
                  <a href={href} target="_blank" rel="noreferrer noopener">
                    {children}
                  </a>
                ),
              }}
            >
              {message.content}
            </ReactMarkdown>
          ) : streaming ? (
            <span className="typing-dots" aria-label="Thinking">
              <span />
              <span />
              <span />
            </span>
          ) : null}
          {streaming && message.content && <span className="stream-cursor" aria-hidden="true" />}
        </div>

        {!streaming && message.content && (
          <div className="message-actions">
            <button type="button" className="action-btn" onClick={copy} title="Copy answer">
              {copied ? <IconCheck /> : <IconCopy />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            {showRegenerate && onRegenerate && (
              <button
                type="button"
                className="action-btn"
                onClick={onRegenerate}
                disabled={actionsDisabled}
                title="Generate a fresh answer to the last question"
              >
                <IconRefresh />
                <span>Regenerate</span>
              </button>
            )}
            {/* Temp ids exist only locally (e.g. a just-stopped reply
                before the server sync lands), so transform — which needs
                the saved message id — waits for the real id. */}
            {onTransform && !message.id.startsWith('temp-') && (
              <span className="transform-group" role="group" aria-label="Rewrite this answer in a mode">
                <span className="transform-label">Rewrite as:</span>
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="mode-btn"
                    disabled={actionsDisabled}
                    title={m.hint}
                    onClick={() => onTransform(message.id, m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(MessageView);
