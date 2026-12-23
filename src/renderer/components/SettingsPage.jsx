import React, { useEffect, useState } from 'react';
import Toggle from './Toggle';

const EMPTY_SETTINGS = {
  downloadRoot: '',
  concurrency: 4,
  unzipEnabled: true,
  structureTemplate: '{artist}/{title}/{kind}',
  sidecarsEnabled: true,
  strictSSL: true
};

const SettingsPage = React.memo(function SettingsPage({ settings, validation, onSave, onReset, onChooseDownloadRoot }) {
  const [draft, setDraft] = useState(EMPTY_SETTINGS);

  useEffect(() => {
    if (settings) {
      setDraft({
        downloadRoot: settings.downloadRoot || '',
        concurrency: settings.concurrency,
        unzipEnabled: Boolean(settings.unzipEnabled),
        structureTemplate: settings.structureTemplate,
        sidecarsEnabled: settings.sidecarsEnabled ?? true,
        strictSSL: settings.strictSSL ?? true
      });
    }
  }, [settings]);

  const handleChange = (event) => {
    const { name, value, type, checked } = event.target;
    setDraft((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
  };

  const handleSave = async () => {
    await onSave(draft);
  };

  const handleReset = async () => {
    await onReset();
  };

  const handleChoose = async () => {
    await onChooseDownloadRoot(draft);
  };

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-2xl font-bold text-slate-900">Settings</h2>
        <p className="text-sm text-slate-600">Configure how downloads are organised and processed.</p>
      </header>

      <div className="space-y-5 rounded-lg border border-slate-300 bg-white p-5">
        <div>
          <label className="block text-sm font-semibold text-slate-800">Download folder</label>
          <div className="mt-2 flex overflow-hidden rounded-md border border-slate-400 bg-slate-50">
            <input
              type="text"
              name="downloadRoot"
              value={draft.downloadRoot}
              placeholder="No folder selected"
              readOnly
              className="flex-1 bg-transparent px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleChoose}
              className="border-l border-slate-400 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              Choose
            </button>
          </div>
          {!validation?.valid && (
            <p className="mt-2 text-xs font-medium text-rose-700">{validation?.reason}</p>
          )}
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <label htmlFor="concurrency" className="block text-sm font-semibold text-slate-800">Parallel downloads</label>
            <input
              id="concurrency"
              name="concurrency"
              type="number"
              min={1}
              value={draft.concurrency}
              onChange={handleChange}
              className="mt-2 w-full rounded-md border border-slate-400 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
            <p className="mt-1 text-xs text-slate-600">Number of files downloaded at the same time.</p>
          </div>

          <div>
            <label htmlFor="structureTemplate" className="block text-sm font-semibold text-slate-800">Folder template</label>
            <input
              id="structureTemplate"
              name="structureTemplate"
              value={draft.structureTemplate}
              onChange={handleChange}
              className="mt-2 w-full rounded-md border border-slate-400 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
            <p className="mt-1 text-xs text-slate-600">Tokens: {'{artist}'}, {'{title}'}, {'{kind}'}</p>
          </div>
        </div>

        <div className="space-y-3 border-t border-slate-200 pt-4">
          <Toggle
            name="unzipEnabled"
            checked={draft.unzipEnabled}
            onChange={handleChange}
            label="Automatically unzip ZIP archives"
          />
          <Toggle
            name="sidecarsEnabled"
            checked={draft.sidecarsEnabled}
            onChange={handleChange}
            label="Write ATTRIBUTION.txt and LICENSE.txt"
          />
          <Toggle
            name="strictSSL"
            checked={draft.strictSSL}
            onChange={handleChange}
            label="Strict SSL certificate validation (disable only if you encounter certificate errors)"
          />
        </div>
      </div>

      <div className="flex space-x-3">
        <button
          type="button"
          onClick={handleSave}
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          Save settings
        </button>
        <button
          type="button"
          onClick={handleReset}
          className="rounded-md border border-slate-400 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
        >
          Reset to defaults
        </button>
      </div>
    </div>
  );
});

export default SettingsPage;

