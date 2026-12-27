import { useEffect, useRef, useState } from 'react';
import { MODES, type Mode } from '../api/client';
import { IconSend, IconStop } from './icons';

interface Props {
  streaming: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** Changing this key remounts the composer (used to focus on new chat). */
  focusKey?: string;
  onSend: (content: string, mode: Mode | null) => void;
  onStop: () => void;
}

/** Message input: Enter to send, Shift+Enter for a new line, an answer-mode
 *  selector that applies to the next reply, and a Stop button while a
 *  reply is streaming. */
export default function Composer({
  streaming,
  disabled,
  placeholder,
  focusKey,
  onSend,
  onStop,
}: Props) {
  const [value, setValue] = useState('');
  const [mode, setMode] = useState<Mode | ''>('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-grow up to a cap, then scroll inside the textarea.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [value]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, [focusKey]);

  const canSend = value.trim().length > 0 && !streaming && !disabled;

  function submit() {
    if (!canSend) return;
    onSend(value.trim(), mode === '' ? null : mode);
    setValue('');
  }

  return (
    <div className="composer-wrap">
      <div className="composer">
        <textarea
          ref={textareaRef}
          className="composer-input"
          value={value}
          rows={1}
          placeholder={placeholder ?? 'Ask anything… (Enter to send, Shift+Enter for a new line)'}
          disabled={disabled}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          aria-label="Message"
        />
        <div className="composer-actions">
          <label className="visually-hidden" htmlFor="composer-mode">
            Answer mode for next reply
          </label>
          <select
            id="composer-mode"
            className="mode-select"
            value={mode}
            disabled={disabled || streaming}
            onChange={(e) => setMode(e.target.value as Mode | '')}
            title="Answer mode for the next reply"
          >
            <option value="">Normal mode</option>
            {MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} — {m.hint}
              </option>
            ))}
          </select>
          {streaming ? (
            <button type="button" className="stop-btn" onClick={onStop} aria-label="Stop generating">
              <IconStop />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              className="send-btn"
              onClick={submit}
              disabled={!canSend}
              aria-label="Send message"
            >
              <IconSend />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
