import React from 'react';

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const precision = value >= 10 || unitIndex === 0 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[unitIndex]}`;
}

function buildStatusLabel(item) {
  switch (item.status) {
    case 'completed':
      return 'Completed';
    case 'error':
      return 'Error';
    case 'in-progress':
      return 'Downloading';
    case 'queued':
    default:
      return 'Queued';
  }
}

const DownloadsPage = React.memo(function DownloadsPage({
  downloads,
  isPaused,
  onPause,
  onResume,
  onRetry,
  onRemove,
  onClearCompleted,
  validation,
  settings
}) {
  const downloadRoot = settings?.downloadRoot || 'Not selected';
  const hasCompleted = downloads.some((item) => item.status === 'completed');

  const pauseButtonClasses = [
    'rounded-md px-4 py-2 text-sm font-semibold transition-colors',
    isPaused
      ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
      : 'bg-indigo-600 text-white hover:bg-indigo-700'
  ].join(' ');
  const resumeButtonClasses = [
    'rounded-md px-4 py-2 text-sm font-semibold transition-colors',
    !validation?.valid || !isPaused
      ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
      : 'bg-emerald-600 text-white hover:bg-emerald-700'
  ].join(' ');

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-slate-800">Downloads</h2>
          <p className="text-sm text-slate-500">
            Destination:{' '}
            <span className="font-mono text-slate-600">{downloadRoot}</span>
          </p>
        </div>
        <div className="flex items-center space-x-2">
          {hasCompleted && (
            <button
              onClick={onClearCompleted}
              className="rounded border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Clear completed
            </button>
          )}
          <button onClick={onPause} disabled={isPaused} className={pauseButtonClasses}>
            Pause
          </button>
          <button onClick={onResume} disabled={!validation?.valid || !isPaused} className={resumeButtonClasses}>
            Resume
          </button>
        </div>
      </header>

      {downloads.length === 0 ? (
        <div className="rounded border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          No downloads enqueued yet. Start from the Discover tab after selecting items.
        </div>
      ) : (
        <ul className="space-y-3">
          {downloads.map((item) => {
            const statusLabel = buildStatusLabel(item);
            const percent = Math.max(0, Math.min(100, item.progress?.percent ?? 0));
            const received = item.progress?.received;
            const total = item.progress?.total;
            const progressLabel = Number.isFinite(received)
              ? `${formatBytes(received)}${Number.isFinite(total) ? ` / ${formatBytes(total)}` : ''}`
              : '';
            const barColor = item.status === 'error'
              ? 'bg-rose-600'
              : item.status === 'completed'
                ? 'bg-emerald-600'
                : 'bg-indigo-600';

            return (
              <li key={item.jobId} className="rounded-md border border-slate-300 bg-white p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-800">{item.filename || item.url}</p>
                    <p className={`text-xs ${item.status === 'error' ? 'text-rose-600' : 'text-slate-500'}`}>
                      {statusLabel}{item.error ? ` - ${item.error}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="text-xs text-slate-500">{progressLabel}</div>
                    {item.status === 'error' && item.job && (
                      <button
                        onClick={() => onRetry(item.job)}
                        disabled={!validation?.valid}
                        className="rounded bg-slate-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                      >
                        Retry
                      </button>
                    )}
                    {(item.status === 'completed' || item.status === 'error') && (
                      <button
                        onClick={() => onRemove(item.jobId)}
                        className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-3 h-2 rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all ${barColor}`}
                    style={{ width: `${percent}%` }}
                  ></div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {!validation?.valid && (
        <div className="rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          Downloads will remain paused until a valid folder is selected in Settings.
        </div>
      )}
    </div>
  );
});

export default DownloadsPage;