import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api, type Analysis } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatCount, formatDateTime, formatInr } from '../utils/format';
import { BrandMark, IconArrowLeft, IconCheck, IconClose, IconLogout, IconTrash, IconUpload } from '../components/icons';

function scoreClass(score: number): string {
  if (score >= 75) return 'good';
  if (score >= 50) return 'okay';
  return 'low';
}

/** Circular score ring drawn with SVG stroke-dasharray (no chart library). */
function ScoreRing({ score }: { score: number | null }) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const filled = score === null ? 0 : (Math.max(0, Math.min(100, score)) / 100) * circumference;
  return (
    <div className="score-ring-wrap">
      <svg className="score-ring" width="128" height="128" viewBox="0 0 128 128" role="img"
        aria-label={score === null ? 'No score available' : `Match score ${score} out of 100`}>
        <circle cx="64" cy="64" r={radius} className="score-ring-track" />
        <circle
          cx="64"
          cy="64"
          r={radius}
          className={`score-ring-fill ${score === null ? '' : scoreClass(score)}`}
          strokeDasharray={`${filled} ${circumference}`}
          transform="rotate(-90 64 64)"
        />
      </svg>
      <div className="score-ring-center">
        <span className="score-value">{score === null ? '—' : Math.round(score)}</span>
        <span className="score-label">{score === null ? 'no score' : 'match score'}</span>
      </div>
    </div>
  );
}

function AnalysisResult({ analysis }: { analysis: Analysis }) {
  return (
    <div className="analysis-result">
      <div className="analysis-head">
        <ScoreRing score={analysis.score} />
        <div className="analysis-summary-block">
          <h3>{analysis.role ? `For: ${analysis.role}` : 'Resume vs job description'}</h3>
          <p className="analysis-summary">{analysis.summary}</p>
          <p className="analysis-meta">
            {formatDateTime(analysis.createdAt)}
            {analysis.model && ` · ${analysis.model}`}
            {analysis.costInr !== undefined && analysis.costInr > 0 &&
              ` · ${formatInr(analysis.costInr)}`}
          </p>
          {analysis.score !== null && (
            <div className="score-bar" aria-hidden="true">
              <div
                className={`score-bar-fill ${scoreClass(analysis.score)}`}
                style={{ width: `${Math.max(0, Math.min(100, analysis.score))}%` }}
              />
            </div>
          )}
        </div>
      </div>

      <div className="skills-grid">
        <div className="skills-block">
          <h4>
            <IconCheck size={15} /> Matched skills
          </h4>
          {analysis.matchedSkills.length > 0 ? (
            <div className="chip-row">
              {analysis.matchedSkills.map((skill) => (
                <span key={skill} className="skill-chip matched">
                  {skill}
                </span>
              ))}
            </div>
          ) : (
            <p className="skills-empty">No matched skills found.</p>
          )}
        </div>
        <div className="skills-block">
          <h4>
            <IconClose size={15} /> Missing skills
          </h4>
          {analysis.missingSkills.length > 0 ? (
            <div className="chip-row">
              {analysis.missingSkills.map((skill) => (
                <span key={skill} className="skill-chip missing">
                  {skill}
                </span>
              ))}
            </div>
          ) : (
            <p className="skills-empty">Nothing important missing. Well matched.</p>
          )}
        </div>
      </div>

      {analysis.fixes.length > 0 && (
        <div className="fixes-block">
          <h4>Fixes to improve your chances</h4>
          <ol className="fixes-list">
            {analysis.fixes.map((fix, index) => (
              <li key={index}>{fix}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

export default function ResumeJd() {
  const { user, logout } = useAuth();
  const [role, setRole] = useState('');
  const [resumeText, setResumeText] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [result, setResult] = useState<Analysis | null>(null);
  const [history, setHistory] = useState<Analysis[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [analysing, setAnalysing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listAnalyses()
      .then(({ analyses }) => {
        if (!cancelled) setHistory(analyses);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // allow re-selecting the same file later
    if (!file) return;
    try {
      const text = await file.text();
      setResumeText(text);
      setError(null);
    } catch {
      setError('That file could not be read. Please paste your resume text instead.');
    }
  }

  async function analyse() {
    if (analysing) return;
    if (!resumeText.trim() || !jobDescription.trim()) {
      setError('Please add both your resume text and the job description.');
      return;
    }
    setAnalysing(true);
    setError(null);
    try {
      const { analysis } = await api.analyseResumeJd(resumeText, jobDescription, role);
      setResult(analysis);
      setHistory((prev) => [analysis, ...prev.filter((a) => a.id !== analysis.id)]);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'The analysis failed. Please try again in a moment.',
      );
    } finally {
      setAnalysing(false);
    }
  }

  async function deleteAnalysis(id: string) {
    try {
      await api.deleteAnalysis(id);
      setHistory((prev) => prev.filter((a) => a.id !== id));
      if (result?.id === id) setResult(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete that analysis.');
    } finally {
      setConfirmDeleteId(null);
    }
  }

  return (
    <div className="page-scroll">
      <header className="page-header">
        <Link to="/" className="back-link">
          <IconArrowLeft />
          <span>Back to chat</span>
        </Link>
        <div className="brand">
          <BrandMark size={28} />
          <span className="brand-name dark">Sarthi</span>
        </div>
        <div className="page-header-user">
          {user && <span className="page-header-email">{user.email}</span>}
          <button
            type="button"
            className="icon-btn"
            onClick={() => void logout()}
            title="Log out"
            aria-label="Log out"
          >
            <IconLogout />
          </button>
        </div>
      </header>

      <main className="resume-page">
        <h1>Resume vs job description</h1>
        <p className="page-sub">
          Paste your resume and a job description. Sarthi scores the match, shows which
          skills line up, which are missing, and what to fix first.
        </p>

        {error && (
          <div className="error-banner standalone" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="icon-btn small"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
            >
              <IconClose size={15} />
            </button>
          </div>
        )}

        <div className="resume-form">
          <label className="field">
            <span>Role (optional)</span>
            <input
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="e.g. Frontend Developer"
            />
          </label>

          <div className="resume-columns">
            <div className="field">
              <span className="field-label-row">
                <label htmlFor="resume-text">Your resume</label>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <IconUpload size={14} /> Load .txt file
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,text/plain"
                  className="visually-hidden"
                  onChange={(e) => void handleFile(e)}
                  aria-label="Load resume from a text file"
                />
              </span>
              <textarea
                id="resume-text"
                value={resumeText}
                onChange={(e) => setResumeText(e.target.value)}
                placeholder="Paste your resume text here…"
                rows={12}
              />
              <span className="char-count">{formatCount(resumeText.length)} characters</span>
            </div>

            <div className="field">
              <span className="field-label-row">
                <label htmlFor="jd-text">Job description</label>
              </span>
              <textarea
                id="jd-text"
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                placeholder="Paste the job description here…"
                rows={12}
              />
              <span className="char-count">{formatCount(jobDescription.length)} characters</span>
            </div>
          </div>

          <div className="resume-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => void analyse()}
              disabled={analysing || !resumeText.trim() || !jobDescription.trim()}
            >
              {analysing ? 'Analysing…' : 'Analyse match'}
            </button>
            {analysing && (
              <span className="analysing-note">This can take a few seconds on free tiers.</span>
            )}
          </div>
        </div>

        {result && <AnalysisResult analysis={result} />}

        <section className="history-section">
          <h2>Past analyses</h2>
          {historyLoading && <p className="history-empty">Loading…</p>}
          {!historyLoading && history.length === 0 && (
            <p className="history-empty">No analyses yet. Your results will be saved here.</p>
          )}
          <ul className="history-list">
            {history.map((analysis) => (
              <li key={analysis.id} className={`history-item${result?.id === analysis.id ? ' active' : ''}`}>
                <button
                  type="button"
                  className="history-main"
                  onClick={() => setResult(analysis)}
                >
                  <span className={`history-score ${analysis.score === null ? '' : scoreClass(analysis.score)}`}>
                    {analysis.score === null ? '—' : Math.round(analysis.score)}
                  </span>
                  <span className="history-text">
                    <span className="history-role">{analysis.role || 'Resume vs JD'}</span>
                    <span className="history-meta">
                      {formatDateTime(analysis.createdAt)} · {analysis.matchedSkills.length} matched ·{' '}
                      {analysis.missingSkills.length} missing
                    </span>
                  </span>
                </button>
                {confirmDeleteId === analysis.id ? (
                  <span className="delete-confirm inline">
                    <button
                      type="button"
                      className="confirm-delete-btn"
                      onClick={() => void deleteAnalysis(analysis.id)}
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
                  </span>
                ) : (
                  <button
                    type="button"
                    className="icon-btn small danger"
                    title="Delete analysis"
                    aria-label="Delete analysis"
                    onClick={() => setConfirmDeleteId(analysis.id)}
                  >
                    <IconTrash />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
