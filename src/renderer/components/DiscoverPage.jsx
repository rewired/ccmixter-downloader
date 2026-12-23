import React, { useEffect, useMemo, useRef, useState } from 'react';

const SORT_OPTIONS = {
  DATE_DESC: 'date-desc',
  DATE_ASC: 'date-asc',
  TITLE_ASC: 'title-asc',
  TITLE_DESC: 'title-desc'
};

function normalizeSources(input) {
  return (input || '')
    .split(/\s+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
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

function formatShortDate(trackInfo) {
  if (Number.isFinite(trackInfo?.uploadTimestamp)) {
    return new Date(trackInfo.uploadTimestamp).toLocaleDateString();
  }
  return trackInfo?.uploadDate || '';
}

function isPlayableJob(job) {
  if (!job || job.isZip) return false;
  const target = `${job.filename || ''} ${(job.url || '').split('?')[0]}`.toLowerCase();
  return /\.(mp3|flac|ogg|wav)\b/.test(target);
}

function findPreferredPlayableJob(jobs) {
  const playable = (jobs || []).filter(isPlayableJob);
  if (!playable.length) return null;
  const byExt = (ext) => playable.find((j) => (j.filename || j.url || '').toLowerCase().split('?')[0].endsWith(ext));
  return byExt('.mp3') || byExt('.flac') || byExt('.ogg') || byExt('.wav') || playable[0];
}

const DiscoverPage = React.memo(function DiscoverPage({ addLog, onEnqueue, downloadRootValid }) {
  const [sources, setSources] = useState('');
  const [results, setResults] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  const [expandedKeys, setExpandedKeys] = useState(() => new Set());
  const [sortBy, setSortBy] = useState(SORT_OPTIONS.DATE_DESC);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [discoverProgress, setDiscoverProgress] = useState(null);

  const [activeAudio, setActiveAudio] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef(null);

  const trackEntries = useMemo(
    () =>
      results.map((track, index) => ({
        track,
        key: `${track.uploadId || track.source}-${index}`,
        jobs: track.jobs || [],
        playableJob: findPreferredPlayableJob(track.jobs),
        title: track.trackInfo?.title || `Upload ${track.uploadId || ''}`,
        timestamp: Number.isFinite(track.trackInfo?.uploadTimestamp) ? track.trackInfo.uploadTimestamp : null,
        originalIndex: index
      })),
    [results]
  );

  const sortedEntries = useMemo(() => {
    const list = [...trackEntries];
    switch (sortBy) {
      case SORT_OPTIONS.TITLE_ASC:
        list.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case SORT_OPTIONS.TITLE_DESC:
        list.sort((a, b) => b.title.localeCompare(a.title));
        break;
      case SORT_OPTIONS.DATE_ASC:
        list.sort((a, b) => (a.timestamp ?? Infinity) - (b.timestamp ?? Infinity));
        break;
      case SORT_OPTIONS.DATE_DESC:
      default:
        list.sort((a, b) => (b.timestamp ?? -Infinity) - (a.timestamp ?? -Infinity));
        break;
    }
    return list;
  }, [trackEntries, sortBy]);

  useEffect(() => {
    setSelectedKeys(new Set());
    setExpandedKeys(new Set());
  }, [trackEntries]);

  useEffect(() => {
    if (typeof window.ccm?.onDiscoverProgress !== 'function') return undefined;
    return window.ccm.onDiscoverProgress((progress) => {
      setDiscoverProgress(progress);
    });
  }, []);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !activeAudio?.url) return;
    el.src = activeAudio.url;
    el.play().catch((err) => {
      addLog(`Audio preview failed: ${err?.message || String(err)}`);
    });
  }, [activeAudio, addLog]);

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isSearchActive = normalizedSearch.length >= 3;

  const visibleEntries = useMemo(() => {
    if (!isSearchActive) return sortedEntries;
    return sortedEntries.filter((entry) => {
      const info = entry.track.trackInfo || {};
      const haystack = [
        entry.title,
        info.artist,
        info.artistSlug,
        info.licenseName,
        ...entry.jobs.map((j) => j.filename)
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedSearch);
    });
  }, [sortedEntries, isSearchActive, normalizedSearch]);

  const totalJobs = useMemo(
    () => trackEntries.reduce((sum, entry) => sum + entry.jobs.length, 0),
    [trackEntries]
  );

  const selectableEntries = useMemo(
    () => visibleEntries.filter((entry) => entry.jobs.length > 0),
    [visibleEntries]
  );

  const selectedJobs = useMemo(() => {
    const collected = [];
    for (const entry of trackEntries) {
      if (entry.jobs.length > 0 && selectedKeys.has(entry.key)) {
        collected.push(...entry.jobs);
      }
    }
    return collected;
  }, [trackEntries, selectedKeys]);

  const allSelected =
    selectableEntries.length > 0 &&
    selectableEntries.every((entry) => selectedKeys.has(entry.key));

  const handleDiscover = async () => {
    const parsedSources = normalizeSources(sources);
    if (parsedSources.length === 0) {
      addLog('Enter at least one ccMixter track or artist URL.');
      return;
    }

    setLoading(true);
    setDiscoverProgress(null);
    addLog(`Starting discovery for ${parsedSources.length} source(s).`);

    try {
      const discoveryResults = await window.ccm.discover({ sources: parsedSources });
      setResults(discoveryResults);
      const totalFiles = discoveryResults.reduce(
        (sum, track) => sum + (track.jobs?.length || 0),
        0
      );
      addLog(
        `Discovery finished. Found ${discoveryResults.length} upload(s) with ${totalFiles} file(s).`
      );
    } catch (error) {
      addLog(`Discovery failed: ${error?.message || String(error)}`);
    } finally {
      setLoading(false);
      setDiscoverProgress(null);
    }
  };

  const handleEnqueueTrack = (jobs) => {
    if (!jobs || jobs.length === 0) return;
    onEnqueue(jobs);
  };

  const toggleTrackSelection = (key) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const entry of selectableEntries) next.delete(entry.key);
      } else {
        for (const entry of selectableEntries) next.add(entry.key);
      }
      return next;
    });
  };

  const toggleExpand = (key) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleTogglePlay = (job, trackTitle, trackArtist) => {
    if (!job?.url) return;
    if (activeAudio?.url === job.url) {
      const el = audioRef.current;
      if (el) {
        if (el.paused) el.play().catch(() => {});
        else el.pause();
      }
      return;
    }
    setActiveAudio({
      url: job.url,
      filename: job.filename,
      title: trackTitle,
      artist: trackArtist
    });
  };

  const handleStopAudio = () => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    setActiveAudio(null);
    setIsPlaying(false);
  };

  const discoverButtonClasses = [
    'rounded-md px-5 py-2 text-sm font-semibold transition-colors',
    loading
      ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
      : 'bg-indigo-600 text-white hover:bg-indigo-700'
  ].join(' ');

  const enqueueSelectedClasses = [
    'rounded-md px-3.5 py-1.5 text-sm font-semibold transition-colors',
    selectedJobs.length === 0 || !downloadRootValid
      ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
      : 'bg-emerald-600 text-white hover:bg-emerald-700'
  ].join(' ');

  const progressPercent = useMemo(() => {
    if (!discoverProgress) return null;
    if ((discoverProgress.phase === 'tracks' || discoverProgress.phase === 'track') && discoverProgress.total > 0) {
      return Math.min(100, Math.round((discoverProgress.completed / discoverProgress.total) * 100));
    }
    return null;
  }, [discoverProgress]);

  const progressHeading = useMemo(() => {
    if (!discoverProgress) return 'Discovering uploads…';
    const prefix = discoverProgress.totalSources > 1
      ? `Source ${discoverProgress.sourceIndex}/${discoverProgress.totalSources} • `
      : '';
    return `${prefix}${discoverProgress.artist || 'ccMixter'}`;
  }, [discoverProgress]);

  const progressDetail = useMemo(() => {
    if (!discoverProgress) return 'Connecting to ccMixter…';
    if (discoverProgress.phase === 'crawling') {
      return `Scanning profile page ${discoverProgress.page} (${discoverProgress.found} uploads found)…`;
    }
    if (discoverProgress.phase === 'tracks') {
      return `Discovering tracks ${discoverProgress.currentStart}–${discoverProgress.currentEnd} of ${discoverProgress.total}`;
    }
    if (discoverProgress.phase === 'track') {
      return `Discovering ${discoverProgress.label}`;
    }
    return 'Working…';
  }, [discoverProgress]);

  return (
    <div className="space-y-4">
      {loading && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm"
          role="status"
          aria-live="polite"
        >
          <div className="w-full max-w-md space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center gap-3">
              <div className="h-6 w-6 shrink-0 animate-spin rounded-full border-2 border-slate-200 border-t-slate-800" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900">{progressHeading}</p>
                <p className="truncate text-xs text-slate-500">{progressDetail}</p>
              </div>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
              {progressPercent !== null ? (
                <div
                  className="h-full rounded-full bg-slate-800 transition-all duration-150"
                  style={{ width: `${progressPercent}%` }}
                />
              ) : (
                <div className="h-full w-1/2 animate-pulse rounded-full bg-slate-700" />
              )}
            </div>
            {progressPercent !== null && (
              <div className="flex justify-between text-xs text-slate-500">
                <span>
                  {discoverProgress.completed} / {discoverProgress.total} tracks
                </span>
                <span>{progressPercent}%</span>
              </div>
            )}
          </div>
        </div>
      )}

      <header className="space-y-1">
        <h2 className="text-2xl font-bold text-slate-900">Discover</h2>
        <p className="text-sm text-slate-600">
          Paste ccMixter track URLs (for example
          <code className="mx-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs text-slate-800">https://ccmixter.org/files/user/id</code>)
          or artist URLs
          <code className="ml-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs text-slate-800">https://ccmixter.org/people/user</code>.
        </p>
      </header>

      <div className="rounded-lg border border-slate-300 bg-white p-4 space-y-3">
        <label htmlFor="discover-sources" className="block text-xs font-semibold uppercase tracking-wide text-slate-700">
          Track or Artist URLs
        </label>
        <textarea
          id="discover-sources"
          value={sources}
          onChange={(event) => setSources(event.target.value)}
          placeholder="https://ccmixter.org/people/7OOP3D"
          className="min-h-[100px] w-full rounded-md border border-slate-400 bg-slate-50 p-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-indigo-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-200"
        />
        <div className="flex items-center justify-between">
          <div className="text-xs font-medium text-slate-600">
            Discovered uploads: {results.length} • Files: {totalJobs}
          </div>
          <button
            onClick={handleDiscover}
            disabled={loading}
            className={discoverButtonClasses}
          >
            {loading ? 'Discovering...' : 'Discover'}
          </button>
        </div>
      </div>

      {activeAudio && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded border border-slate-300 bg-slate-900 px-4 py-2.5 text-white">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{activeAudio.title}</p>
            <p className="truncate text-xs text-slate-300">
              {activeAudio.artist} • {activeAudio.filename}
            </p>
          </div>
          <audio
            ref={audioRef}
            controls
            className="h-8 max-w-full"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onError={() => addLog(`Failed to stream audio: ${activeAudio.filename}`)}
          />
          <button
            type="button"
            onClick={handleStopAudio}
            className="rounded border border-slate-600 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
          >
            Close
          </button>
        </div>
      )}

      {trackEntries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-300 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-800">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAll}
                disabled={selectableEntries.length === 0}
                className="h-4 w-4 rounded border-slate-400 accent-indigo-600 focus:ring-indigo-500"
              />
              <span>
                Select all ({selectedKeys.size}/{trackEntries.length})
              </span>
            </label>
            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search (min. 3 chars)…"
                aria-label="Filter discovered downloads"
                className="w-60 rounded-md border border-slate-400 bg-slate-50 py-1.5 pl-3 pr-7 text-xs text-slate-900 placeholder:text-slate-500 focus:border-indigo-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 px-1 text-sm font-bold text-slate-500 hover:text-slate-900"
                >
                  ×
                </button>
              )}
            </div>
            {isSearchActive && (
              <span className="text-xs font-medium text-indigo-700">
                Showing {visibleEntries.length} of {trackEntries.length}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <span>Sort:</span>
              <select
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value)}
                className="rounded-md border border-slate-400 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-indigo-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-200"
              >
                <option value={SORT_OPTIONS.DATE_DESC}>Newest first</option>
                <option value={SORT_OPTIONS.DATE_ASC}>Oldest first</option>
                <option value={SORT_OPTIONS.TITLE_ASC}>Title (A–Z)</option>
                <option value={SORT_OPTIONS.TITLE_DESC}>Title (Z–A)</option>
              </select>
            </label>
            <button
              onClick={() => handleEnqueueTrack(selectedJobs)}
              disabled={selectedJobs.length === 0 || !downloadRootValid}
              className={enqueueSelectedClasses}
            >
              Enqueue Selected ({selectedJobs.length} files)
            </button>
          </div>
        </div>
      )}

      <section className="space-y-2">
        {visibleEntries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-400 bg-white p-6 text-center text-sm text-slate-600">
            {isSearchActive
              ? `No uploads match "${searchQuery.trim()}".`
              : 'Results appear here after discovery. Artist inputs may produce multiple uploads.'}
          </div>
        ) : (
          visibleEntries.map(({ track, key: trackKey, jobs, playableJob, title: trackTitle }) => {
            const hasJobs = jobs.length > 0;
            const trackArtist = track.trackInfo?.artist || 'Unknown artist';
            const dateLabel = formatShortDate(track.trackInfo);
            const isSelected = selectedKeys.has(trackKey);
            const isExpanded = expandedKeys.has(trackKey);
            const isThisTrackActive = playableJob && activeAudio?.url === playableJob.url;
            const enqueueTrackClasses = [
              'rounded-md px-3 py-1 text-xs font-semibold transition-colors',
              !hasJobs || !downloadRootValid
                ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            ].join(' ');

            return (
              <article
                key={trackKey}
                className="rounded-md border border-slate-300 bg-white px-4 py-3"
                style={{ contentVisibility: 'auto', containIntrinsicSize: '0 64px' }}
              >
                <header className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {hasJobs && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleTrackSelection(trackKey)}
                        aria-label={`Select ${trackTitle}`}
                        className="h-4 w-4 shrink-0 rounded border-slate-400 accent-indigo-600 focus:ring-indigo-500"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => toggleExpand(trackKey)}
                      aria-expanded={isExpanded}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span className="w-4 shrink-0 text-xs text-slate-600">
                        {isExpanded ? '▼' : '▶'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-semibold text-slate-900">{trackTitle}</h3>
                        <p className="truncate text-xs text-slate-600">
                          by {trackArtist}
                          {dateLabel ? ` • ${dateLabel}` : ''}
                          {hasJobs ? ` • ${jobs.length} file(s)` : ''}
                          {track.trackInfo?.licenseName ? ` • ${track.trackInfo.licenseName}` : ''}
                        </p>
                      </div>
                    </button>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {playableJob && (
                      <button
                        type="button"
                        onClick={() => handleTogglePlay(playableJob, trackTitle, trackArtist)}
                        title={`Play ${playableJob.filename}`}
                        className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
                          isThisTrackActive && isPlaying
                            ? 'border-indigo-700 bg-indigo-600 text-white'
                            : 'border-slate-400 bg-white text-slate-800 hover:bg-slate-100'
                        }`}
                      >
                        {isThisTrackActive && isPlaying ? '❚❚ Pause' : '▶ Play'}
                      </button>
                    )}
                    <button
                      onClick={() => handleEnqueueTrack(jobs)}
                      disabled={!hasJobs || !downloadRootValid}
                      className={enqueueTrackClasses}
                    >
                      Enqueue ({jobs.length})
                    </button>
                    <a
                      href={track.trackInfo?.pageUrl || track.source}
                      className="rounded px-1.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      target="_blank"
                      rel="noreferrer"
                      title="View on ccMixter"
                    >
                      ↗
                    </a>
                  </div>
                </header>

                {track.errors?.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs text-rose-600">
                    {track.errors.map((error, errorIndex) => (
                      <li key={`${trackKey}-error-${errorIndex}`}>! {error}</li>
                    ))}
                  </ul>
                )}

                {isExpanded && (
                  <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                    {hasJobs ? (
                      jobs.map((job) => {
                        const sizeLabel = formatBytes(job.size);
                        const playable = isPlayableJob(job);
                        const isThisJobActive = activeAudio?.url === job.url;
                        const jobButtonClasses = [
                          'rounded-md px-3 py-1 text-xs font-semibold transition-colors',
                          downloadRootValid
                            ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                            : 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
                        ].join(' ');

                        return (
                          <div
                            key={job.id || job.url}
                            className="flex items-center justify-between gap-2 rounded-md border border-slate-300 bg-slate-50 px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-slate-900">{job.filename}</p>
                              <p className="text-xs text-slate-600">
                                {job.isZip ? 'ZIP archive' : 'Audio file'}
                                {sizeLabel ? ` • ${sizeLabel}` : ''}
                                {` • ${job.meta?.licenseName || 'License N/A'}`}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              {playable && (
                                <button
                                  type="button"
                                  onClick={() => handleTogglePlay(job, trackTitle, trackArtist)}
                                  className={`rounded-md border px-2 py-1 text-xs font-semibold ${
                                    isThisJobActive && isPlaying
                                      ? 'border-indigo-700 bg-indigo-600 text-white'
                                      : 'border-slate-400 bg-white text-slate-800 hover:bg-slate-100'
                                  }`}
                                >
                                  {isThisJobActive && isPlaying ? '❚❚' : '▶'}
                                </button>
                              )}
                              <button
                                onClick={() => handleEnqueueTrack([job])}
                                disabled={!downloadRootValid}
                                className={jobButtonClasses}
                              >
                                Enqueue
                              </button>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="rounded border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500">
                        No downloadable files discovered for this upload.
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
});

export default DiscoverPage;
