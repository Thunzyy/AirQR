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
        label={t('encoder.liveColor')}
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
