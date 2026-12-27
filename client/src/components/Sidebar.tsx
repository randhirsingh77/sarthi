import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Conversation, UsageToday, User } from '../api/client';
import { formatInr, formatRelativeDate } from '../utils/format';
import UsageMeter from './UsageMeter';
import {
  BrandMark,
  IconBriefcase,
  IconClose,
  IconFileText,
  IconLogout,
  IconPencil,
  IconPlus,
  IconSearch,
  IconTrash,
} from './icons';

interface Props {
  conversations: Conversation[];
  activeId: string | null;
  search: string;
  loading: boolean;
  usage: UsageToday | null;
  user: User;
  /** Mobile overlay visibility; on desktop the sidebar is always shown. */
  open: boolean;
  onClose: () => void;
  onSearchChange: (value: string) => void;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onMockInterview: () => void;
  onLogout: () => void;
}

export default function Sidebar({
  conversations,
  activeId,
  search,
  loading,
  usage,
  user,
  open,
  onClose,
  onSearchChange,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
  onMockInterview,
  onLogout,
}: Props) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  function startRename(conversation: Conversation) {
    setConfirmDeleteId(null);
    setRenamingId(conversation.id);
    setRenameValue(conversation.title);
  }

  function commitRename() {
    if (renamingId && renameValue.trim()) onRename(renamingId, renameValue.trim());
    setRenamingId(null);
  }

  return (
    <>
      {open && <div className="sidebar-scrim" onClick={onClose} aria-hidden="true" />}
      <aside className={`sidebar${open ? ' open' : ''}`} aria-label="Conversations">
        <div className="sidebar-head">
          <div className="brand">
            <BrandMark size={30} />
            <span className="brand-name">Sarthi</span>
          </div>
          <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="Close sidebar">
            <IconClose />
          </button>
        </div>

        <button type="button" className="new-chat-btn" onClick={onNewChat}>
          <IconPlus />
          <span>New chat</span>
        </button>

        <div className="sidebar-tools">
          <button type="button" className="sidebar-tool-btn" onClick={onMockInterview}>
            <IconBriefcase />
            <span>Mock interview</span>
          </button>
          <Link to="/resume-jd" className="sidebar-tool-btn" onClick={onClose}>
            <IconFileText />
            <span>Resume vs JD</span>
          </Link>
        </div>

        <div className="search-box">
          <IconSearch className="search-icon" />
          <input
            type="search"
            value={search}
            placeholder="Search chats…"
            aria-label="Search conversations"
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>

        <nav className="conversation-list" aria-label="Conversation history">
          {loading && conversations.length === 0 && (
            <div className="sidebar-empty">Loading chats…</div>
          )}
          {!loading && conversations.length === 0 && (
            <div className="sidebar-empty">
              {search.trim()
                ? 'No chats match your search.'
                : 'No chats yet. Start your first one above.'}
            </div>
          )}
          {conversations.map((conversation) => {
            const isActive = conversation.id === activeId;
            const isRenaming = renamingId === conversation.id;
            const isConfirming = confirmDeleteId === conversation.id;
            return (
              <div
                key={conversation.id}
                className={`conversation-item${isActive ? ' active' : ''}`}
              >
                {isRenaming ? (
                  <input
                    ref={renameInputRef}
                    className="rename-input"
                    value={renameValue}
                    aria-label="Conversation title"
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      if (e.key === 'Escape') setRenamingId(null);
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="conversation-main"
                      onClick={() => onSelect(conversation.id)}
                      title={conversation.title}
                    >
                      <span className="conversation-title">{conversation.title || 'Untitled chat'}</span>
                      <span className="conversation-meta">
                        {formatRelativeDate(conversation.updatedAt)}
                        {conversation.messageCount > 0 &&
                          ` · ${conversation.messageCount} msgs`}
                        {conversation.totalCostInr > 0 &&
                          ` · ${formatInr(conversation.totalCostInr)}`}
                      </span>
                    </button>
                    <span className="conversation-actions">
                      <button
                        type="button"
                        className="icon-btn small"
                        title="Rename"
                        aria-label={`Rename ${conversation.title}`}
                        onClick={() => startRename(conversation)}
                      >
                        <IconPencil />
                      </button>
                      <button
                        type="button"
                        className="icon-btn small danger"
                        title="Delete"
                        aria-label={`Delete ${conversation.title}`}
                        onClick={() => setConfirmDeleteId(conversation.id)}
                      >
                        <IconTrash />
                      </button>
                    </span>
                  </>
                )}
                {isConfirming && (
                  <div className="delete-confirm">
                    <span>Delete this chat?</span>
                    <button
                      type="button"
                      className="confirm-delete-btn"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        onDelete(conversation.id);
                      }}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      className="confirm-cancel-btn"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Keep
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <UsageMeter usage={usage} />
          <div className="user-row">
            <div className="user-info" title={user.email}>
              <span className="user-name">{user.name}</span>
              <span className="user-email">{user.email}</span>
            </div>
            <button type="button" className="icon-btn" onClick={onLogout} title="Log out" aria-label="Log out">
              <IconLogout />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
