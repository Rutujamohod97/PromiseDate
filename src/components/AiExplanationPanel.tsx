import React, { useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';

interface AiExplanationPanelProps {
  contextType: 'PROMISE_DATE' | 'DISRUPTION_RECOVERY' | 'SCHEDULE_SUMMARY';
  structuredData: Record<string, unknown>;
  buttonLabel?: string;
}

export const AiExplanationPanel: React.FC<AiExplanationPanelProps> = ({
  contextType,
  structuredData,
  buttonLabel = 'Explain Calculated Result',
}) => {
  const [loading, setLoading] = useState(false);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');

  const handleExplain = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contextType,
          question: question.trim() || undefined,
          structuredData,
        }),
      });
      const data = (await res.json()) as { explanation?: string; error?: string };
      if (!res.ok) {
        setError(data.error || 'AI explanation service unavailable.');
      } else {
        setExplanation(data.explanation ?? null);
      }
    } catch {
      setError('Unable to reach explanation endpoint. Deterministic calculations remain valid.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-slate-500" />
          <div>
            <h4 className="text-sm font-semibold text-[#172033]">
              Optional AI Operations Summary
            </h4>
            <p className="text-xs text-slate-500">
              Translates validated engine calculations into plain language. Never alters schedules or capacities.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleExplain()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#172033] hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
        >
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>{loading ? 'Summarizing...' : buttonLabel}</span>
        </button>
      </div>

      <div className="mt-3 flex gap-2">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Optional question about this schedule or recovery trade-off..."
          aria-label="Optional question for explanation"
          className="flex-1 rounded-md border border-slate-200 bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#172033] placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:outline-none"
        />
      </div>

      {error && (
        <p className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          {error}
        </p>
      )}

      {explanation && (
        <div className="mt-3 rounded-md border border-slate-200 bg-[#F8FAFC] p-3 text-xs text-[#172033] leading-relaxed whitespace-pre-line">
          {explanation}
        </div>
      )}
    </div>
  );
};
