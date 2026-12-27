import { useEffect, useRef, useState, type FormEvent } from 'react';
import { IconClose } from './icons';

export interface MockInterviewSetup {
  role: string;
  companyType: string;
  experience: string;
}

interface Props {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onStart: (setup: MockInterviewSetup) => void;
}

const COMPANY_TYPES = [
  'Product-based startup',
  'Large product company',
  'IT services company',
  'Government / PSU',
  'Bank / finance',
  'Any company',
];

const EXPERIENCE_LEVELS = [
  'Fresher (0 years)',
  '0–1 years',
  '1–3 years',
  '3–5 years',
  '5+ years',
  'Student preparing for placements',
];

/** Small setup form; submitting creates a Mock Interview preset chat and
 *  auto-sends the setup message so the first question arrives at once. */
export default function MockInterviewModal({ open, busy, onClose, onStart }: Props) {
  const [role, setRole] = useState('');
  const [companyType, setCompanyType] = useState(COMPANY_TYPES[0]);
  const [experience, setExperience] = useState(EXPERIENCE_LEVELS[0]);
  const roleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) roleInputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!role.trim() || busy) return;
    onStart({ role: role.trim(), companyType, experience });
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mock-interview-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="mock-interview-title">Start a mock interview</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <IconClose />
          </button>
        </div>
        <p className="modal-sub">
          One question at a time, each answer scored out of 10 with feedback.
          Say “end interview” any time for a final report.
        </p>
        <form onSubmit={submit} className="modal-form">
          <label className="field">
            <span>Role you are preparing for</span>
            <input
              ref={roleInputRef}
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="e.g. Frontend Developer, Data Analyst, SSC CGL"
              required
            />
          </label>
          <label className="field">
            <span>Company type</span>
            <select value={companyType} onChange={(e) => setCompanyType(e.target.value)}>
              {COMPANY_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Experience</span>
            <select value={experience} onChange={(e) => setExperience(e.target.value)}>
              {EXPERIENCE_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </label>
          <div className="modal-actions">
            <button type="button" className="btn secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={busy || !role.trim()}>
              {busy ? 'Starting…' : 'Start interview'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
