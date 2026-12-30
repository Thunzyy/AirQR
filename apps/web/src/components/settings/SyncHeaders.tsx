import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Toggle } from '../ui';
import { clearServerAuthStatusCache } from '../../services/serverAuth';
import { clearHeaders, headersFor, saveHeaders } from '../../services/syncHeaders';

const empty = { name: '', value: '' };
export function SyncHeaders({ origin, onChange }: { origin: string; onChange: () => void }) {
  const { t } = useTranslation();
  function refresh() {
    clearServerAuthStatusCache();
    onChange();
  }
  const saved = headersFor(origin);
  const [enabled, enable] = useState(!!saved);
  const [rows, edit] = useState(saved ?? [empty]);
  const [notice, report] = useState('');
  function change(next: typeof rows) {
    edit(next);
    report('');
  }
  function toggle(on: boolean) {
    enable(on);
    if (!on) {
      clearHeaders();
      refresh();
      change([empty]);
    }
  }
  function apply() {
    if (!origin || !saveHeaders(origin, rows)) {
      report(t('settings.invalidHeaders'));
      return;
    }
    refresh();
    report(t('settings.headersApplied'));
  }
  return (
    <div>
      <Toggle
        label={t('settings.httpHeaders')}
        checked={enabled}
        onChange={toggle}
        className="py-2"
      />
      {enabled && (
        <div className="grid gap-3 pt-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="airqr-settings-control min-h-11 px-4 py-2 text-sm font-bold"
              onClick={() =>
                change(
                  ['CF-Access-Client-Id', 'CF-Access-Client-Secret'].map((name) => ({
                    name,
                    value: '',
                  })),
                )
              }
            >
              Cloudflare Access
            </button>
            <button
              type="button"
              className="airqr-settings-control min-h-11 px-4 py-2 text-sm font-bold"
              disabled={rows.length >= 8}
              onClick={() => change([...rows, empty])}
            >
              {t('settings.addHeader')}
            </button>
          </div>
          {rows.map((row, i) => (
            <div className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]" key={i}>
              <label className="min-w-0 text-sm font-semibold">
                {t('settings.headerName')}
                <input
                  className="airqr-settings-control mt-1 min-h-11 w-full px-3 py-2"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoComplete="off"
                  maxLength={64}
                  placeholder="X-Access-Token"
                  value={row.name}
                  onChange={(e) =>
                    change(
                      rows.map((item, k) =>
                        k === i ? { ...item, name: e.target.value } : item,
                      ),
                    )
                  }
                />
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {t('settings.headerValue')}
                <input
                  type="password"
                  autoComplete="off"
                  className="airqr-settings-control mt-1 min-h-11 w-full px-3 py-2"
                  maxLength={4096}
                  value={row.value}
                  onChange={(e) =>
                    change(
                      rows.map((item, k) =>
                        k === i ? { ...item, value: e.target.value } : item,
                      ),
                    )
                  }
                />
              </label>
              {rows.length > 1 && (
                <button
                  type="button"
                  className="airqr-settings-control min-h-11 px-4 py-2 text-sm font-bold"
                  onClick={() => change(rows.filter((_, k) => k !== i))}
                >
                  {t('settings.removeHeader')}
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="airqr-settings-control min-h-11 px-4 py-2 text-sm font-bold"
            onClick={apply}
          >
            {t('settings.applyHeaders')}
          </button>
          {notice && <small role="status">{notice}</small>}
        </div>
      )}
    </div>
  );
}
