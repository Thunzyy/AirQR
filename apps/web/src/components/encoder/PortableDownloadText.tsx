import { useTranslation } from 'react-i18next';
import { PORTABLE_SINGLEFILE_PATH } from '../../utils/linksite';

export default function PortableDownloadText() {
  const { t } = useTranslation();
  return (
    <>
      {t('encoder.encoderLinksiteBody')}{' '}
      <a
        href={PORTABLE_SINGLEFILE_PATH}
        download="airqr-portable.html"
        className="font-semibold underline decoration-current underline-offset-4 transition-opacity hover:opacity-80"
      >
        {t('encoder.downloadHtmlFile')}
      </a>{' '}
      {t('encoder.encoderLinksiteSuffix')}
    </>
  );
}
