import React, { useState } from 'react';
import type { AnomalyEntry } from '../types/telemetry';

interface AnomalyLogPanelProps {
  anomalies: AnomalyEntry[];
  rawLines: string[];
  onClearAnomalies: () => void;
  onExportCsv: () => void;
  onExportAnomalies: () => void;
  sampleCount: number;
}

export const AnomalyLogPanel: React.FC<AnomalyLogPanelProps> = ({
  anomalies,
  rawLines,
  onClearAnomalies,
  onExportCsv,
  onExportAnomalies,
  sampleCount,
}) => {
  const [tab, setTab] = useState<'anomalies' | 'serial'>('anomalies');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'critical' | 'warn'>('all');

  const filtered = anomalies.filter((a) => {
    if (severityFilter === 'all') return true;
    return a.severity === severityFilter;
  });

  const formatTime = (ts: number) => {
    const d = new Date(ts);
    return d.toTimeString().slice(0, 8);
  };

  return (
    <div className="flex h-72 flex-col rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 backdrop-blur-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-zinc-700 bg-zinc-950 p-0.5 text-xs">
            <button
              onClick={() => setTab('anomalies')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                tab === 'anomalies'
                  ? 'bg-zinc-700 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Anomaly Log ({anomalies.length})
            </button>
            <button
              onClick={() => setTab('serial')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                tab === 'serial'
                  ? 'bg-zinc-700 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Raw Serial Console
            </button>
          </div>

          {tab === 'anomalies' && (
            <div className="flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
              {(['all', 'critical', 'warn'] as const).map((sev) => (
                <button
                  key={sev}
                  onClick={() => setSeverityFilter(sev)}
                  className={`rounded px-2 py-0.5 capitalize transition ${
                    severityFilter === sev
                      ? 'bg-zinc-700 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onExportCsv}
            disabled={sampleCount === 0}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-300 transition hover:border-zinc-500 hover:text-white disabled:opacity-40"
          >
            Export CSV ({sampleCount})
          </button>
          <button
            onClick={onExportAnomalies}
            disabled={anomalies.length === 0}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-300 transition hover:border-zinc-500 hover:text-white disabled:opacity-40"
          >
            Export Log JSON
          </button>
          <button
            onClick={onClearAnomalies}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-400 transition hover:text-zinc-200"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs">
        {tab === 'anomalies' ? (
          filtered.length === 0 ? (
            <div className="flex h-full items-center justify-center text-zinc-500">
              No anomalies recorded. Hardware signal looks clean.
            </div>
          ) : (
            <div className="space-y-1">
              {filtered.map((item) => {
                const badgeClass =
                  item.severity === 'critical'
                    ? 'bg-zinc-200 text-zinc-950 border-zinc-100'
                    : item.severity === 'warn'
                      ? 'bg-zinc-700 text-zinc-100 border-zinc-500'
                      : 'bg-zinc-800 text-zinc-300 border-zinc-700';
                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center gap-2 rounded border border-zinc-800/80 bg-zinc-900/70 px-2 py-1"
                  >
                    <span className="text-zinc-500">{formatTime(item.hostTs)}</span>
                    <span className={`rounded border px-1.5 py-0.2 text-[10px] font-semibold ${badgeClass}`}>
                      {item.kind}
                    </span>
                    <span className="text-zinc-200">{item.message}</span>
                    {item.value && <span className="ml-auto text-zinc-400">{item.value}</span>}
                  </div>
                );
              })}
            </div>
          )
        ) : rawLines.length === 0 ? (
          <div className="flex h-full items-center justify-center text-zinc-500">
            No serial traffic yet.
          </div>
        ) : (
          <div className="space-y-0.5 text-[11px] text-zinc-300">
            {rawLines.map((line, i) => (
              <div
                key={i}
                className={
                  line.startsWith('TX>') || line.startsWith('[SIM]')
                    ? 'text-zinc-100 font-semibold'
                    : line.startsWith('ERR>')
                      ? 'text-zinc-400 underline'
                      : 'text-zinc-400'
                }
              >
                {line}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
