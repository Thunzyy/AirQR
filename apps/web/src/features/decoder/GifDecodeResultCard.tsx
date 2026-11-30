import React from "react";
import { useTranslation } from "react-i18next";

import Icon from "../../components/ui/Icon";
import { formatSize as formatBytes } from "../../utils/format";

interface GifDecodeResultCardProps {
  filename: string;
  sizeBytes: number;
  noteContent: string | null;
  onSave: () => void;
  onCopyNote: () => void;
}

// Mirrors the result Container in apps/flutter/lib/decoder_page.dart:
// check icon, 16, title, 8, file name, size, 16, actions.
const GifDecodeResultCard: React.FC<GifDecodeResultCardProps> = ({
  filename,
  sizeBytes,
  noteContent,
  onSave,
  onCopyNote,
}) => {
  const { t } = useTranslation();

  return (
    <div
      data-testid="gif-decode-result"
      className="airqr-liquid-card rounded-[34px] p-5"
    >
      <div className="flex flex-col items-center text-center">
        <Icon name="check_circle" className="text-5xl text-[var(--airqr-success-text)]" />
        <p className="mt-4 text-lg font-bold text-[var(--airqr-text-primary)]">
          {t("decoder.decodingComplete")}
        </p>
        <p className="mt-2 break-all text-[var(--airqr-text-secondary)]">{filename}</p>
        <p className="text-[var(--airqr-text-muted)]">{formatBytes(sizeBytes)}</p>
        {noteContent ? (
          <div className="airqr-liquid-subcard mt-4 w-full rounded-[24px] p-4 text-left">
            <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-6 text-[var(--airqr-text-primary)]">
              {noteContent}
            </pre>
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          {noteContent ? (
            <button
              onClick={onCopyNote}
              className="airqr-action-button airqr-action-button-accent flex items-center gap-2 rounded-full px-6 py-3 font-bold transition-colors"
            >
              <Icon name="content_copy" />
              {t("scanner.copyToClipboard")}
            </button>
          ) : null}
          <button
            onClick={onSave}
            className="airqr-primary-button flex items-center gap-2 rounded-full px-8 py-3 font-bold transition-colors"
          >
            <Icon name="save" />
            {t("decoder.saveFile")}
          </button>
        </div>
      </div>
    </div>
  );
};

export default GifDecodeResultCard;
