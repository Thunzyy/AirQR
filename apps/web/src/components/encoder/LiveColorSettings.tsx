import { useTranslation } from 'react-i18next';
import type { EncoderConfig } from '../../types';
import { Toggle } from '../ui';

interface LiveColorSettingsProps {
  config: EncoderConfig;
  onConfigChange: (updates: Partial<EncoderConfig>) => void;
}

export default function LiveColorSettings({ config, onConfigChange }: LiveColorSettingsProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <Toggle
        label={
          <span className="inline-flex items-center gap-2">
            <span>{t('encoder.liveColor')}</span>
            <span className="rounded-full bg-[var(--airqr-accent-soft)] px-2 py-0.5 text-[11px] font-bold leading-4 text-[var(--airqr-accent-text)]">
              {t('common.beta')}
            </span>
          </span>
        }
        checked={config.liveColor === true}
        onChange={(liveColor) => onConfigChange({ liveColor })}
      />
      {config.liveColor === true && (
        <label className="flex items-center justify-between gap-3 text-sm font-medium text-[var(--airqr-text-primary)]">
          {t('encoder.livePalette')}
          <select
            aria-label={t('encoder.livePalette')}
            value={config.liveLayers ?? 3}
            onChange={({ target }) => onConfigChange({
              liveLayers: target.value === '2' ? 2 : target.value === '4' ? 4 : 3,
            })}
            className="airqr-input cursor-pointer px-3 py-2 text-sm font-semibold"
          >
            {[2, 3, 4].map(bits => (
              <option key={bits} value={bits}>
                {t('encoder.liveColors', { count: 1 << bits })}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
