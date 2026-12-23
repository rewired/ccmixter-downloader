import React, { useEffect, useRef } from 'react';

const LogView = React.memo(function LogView({ logs, collapsed, onToggle }) {
  const scrollRef = useRef(null);

  useEffect(() => {
    if (collapsed) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs, collapsed]);

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-200">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between border-b border-slate-800 px-4 py-2 text-xs uppercase tracking-wide text-slate-300 hover:bg-slate-900"
      >
        <span className="flex items-center gap-2">
          <span>{collapsed ? '▲' : '▼'}</span>
          <span>Activity Log</span>
        </span>
        <span className="text-slate-400">
          {logs.length} entries • {collapsed ? 'Show' : 'Hide'}
        </span>
      </button>
      {!collapsed && (
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 text-xs font-mono">
          {logs.length === 0 ? (
            <p className="text-slate-500">Logs will appear here as you discover and download files.</p>
          ) : (
            logs.map((entry, index) => <div key={index} className="py-0.5">{entry}</div>)
          )}
        </div>
      )}
    </div>
  );
});

export default LogView;
