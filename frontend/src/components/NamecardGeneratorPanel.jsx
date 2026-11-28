import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../hooks/useI18n';

const DEFAULT_ADJUSTMENT = { x: 0, y: 0, scale: 100 };
const NAMES_PER_PAGE = 4;

function getName(person) {
  return [person.first_name, person.last_name].filter(Boolean).join(' ');
}

function PdfArtwork({ file, t }) {
  const canvasRef = useRef(null);
  const [status, setStatus] = useState('empty');

  useEffect(() => {
    let cancelled = false;
    let loadingTask;
    let renderTask;
    const canvas = canvasRef.current;

    if (!file) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      setStatus('empty');
      return undefined;
    }

    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    setStatus('loading');

    const renderFirstPage = async () => {
      try {
        const [pdfjs, worker] = await Promise.all([
          import('pdfjs-dist'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        ]);
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        loadingTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
        const pdf = await loadingTask.promise;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: 2 });
        const currentCanvas = canvasRef.current;
        const context = currentCanvas?.getContext('2d');

        if (!currentCanvas || !context) {
          throw new Error('Canvas 2D context is unavailable');
        }

        currentCanvas.width = Math.ceil(viewport.width);
        currentCanvas.height = Math.ceil(viewport.height);
        renderTask = page.render({ canvasContext: context, viewport });
        await renderTask.promise;

        if (!cancelled) setStatus('ready');
      } catch (error) {
        if (!cancelled) {
          console.error('Unable to render uploaded namecard PDF', error);
          setStatus('error');
        }
      }
    };

    renderFirstPage();

    return () => {
      cancelled = true;
      renderTask?.cancel();
      if (loadingTask) {
        Promise.resolve().then(() => loadingTask.destroy()).catch(error => {
          console.error('Unable to release namecard PDF resources', error);
        });
      }
    };
  }, [file]);

  return (
    <>
      <canvas ref={canvasRef} aria-hidden="true"
        className={`absolute inset-0 h-full w-full object-contain ${file ? '' : 'hidden'}`} />
      {status === 'loading' && (
        <span role="status" className="absolute left-2 top-2 rounded bg-white/90 px-2 py-1 text-xs">
          {t('namecards.pdf_loading')}
        </span>
      )}
      {status === 'error' && (
        <span role="alert" className="absolute inset-x-3 top-1/2 -translate-y-1/2 rounded bg-white/95 p-3 text-center text-xs text-red-700">
          {t('namecards.pdf_error')}
        </span>
      )}
    </>
  );
}

export default function NamecardGeneratorPanel({ participantList = [] }) {
  const { t } = useI18n();
  const participants = useMemo(
    () => participantList.filter(person => person.registration_status !== 'cancelled'),
    [participantList],
  );
  const [frontFile, setFrontFile] = useState(null);
  const [backFile, setBackFile] = useState(null);
  const [fontFile, setFontFile] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [side, setSide] = useState('front');
  const [adjustments, setAdjustments] = useState({});
  const [previewFontFamily, setPreviewFontFamily] = useState('');
  const [fontPreviewStatus, setFontPreviewStatus] = useState('empty');
  const [exportStatus, setExportStatus] = useState('');
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    if (!fontFile) {
      setPreviewFontFamily('');
      setFontPreviewStatus('empty');
      return undefined;
    }

    let cancelled = false;
    let fontFace;
    setPreviewFontFamily('');
    setFontPreviewStatus('loading');

    const loadPreviewFont = async () => {
      try {
        if (typeof FontFace === 'undefined') {
          throw new Error('FontFace API is unavailable');
        }
        fontFace = new FontFace('MoimioNamecardFont', await fontFile.arrayBuffer());
        await fontFace.load();
        if (cancelled) return;
        document.fonts.add(fontFace);
        setPreviewFontFamily(fontFace.family);
        setFontPreviewStatus('ready');
      } catch (error) {
        if (!cancelled) {
          console.error('Unable to load uploaded namecard font for preview', error);
          setFontPreviewStatus('error');
        }
      }
    };

    loadPreviewFont();
    return () => {
      cancelled = true;
      if (fontFace && document.fonts) document.fonts.delete(fontFace);
    };
  }, [fontFile]);
  const activeId = participants.some(person => person.id === selectedId)
    ? selectedId
    : participants[0]?.id || '';
  const participant = participants.find(person => person.id === activeId);
  const adjustment = adjustments[activeId] || DEFAULT_ADJUSTMENT;
  const participantIndex = participant
    ? participants.findIndex(person => person.id === activeId)
    : -1;
  const sheetIndex = participantIndex >= 0
    ? Math.floor(participantIndex / NAMES_PER_PAGE)
    : 0;
  const pageParticipants = participants.slice(
    sheetIndex * NAMES_PER_PAGE,
    (sheetIndex + 1) * NAMES_PER_PAGE,
  );
  const totalPages = Math.ceil(participants.length / NAMES_PER_PAGE) * 2;
  const pageNumber = participant
    ? sheetIndex * 2 + (side === 'front' ? 1 : 2)
    : 0;
  const artworkFile = side === 'front' ? frontFile : backFile;

  const changeAdjustment = (key, value) => {
    if (!activeId) return;
    setAdjustments(current => ({
      ...current,
      [activeId]: {
        ...(current[activeId] || DEFAULT_ADJUSTMENT),
        [key]: Number(value),
      },
    }));
  };

  const resetAdjustment = () => {
    if (!activeId) return;
    setAdjustments(current => ({ ...current, [activeId]: { ...DEFAULT_ADJUSTMENT } }));
  };

  const moveParticipant = (offset) => {
    if (!participants.length) return;
    const index = participants.findIndex(person => person.id === activeId);
    const next = (index + offset + participants.length) % participants.length;
    setSelectedId(participants[next].id);
    setSide('front');
  };

  const handleExport = async () => {
    if (
      !frontFile
      || !backFile
      || !fontFile
      || fontPreviewStatus !== 'ready'
      || !participants.length
      || isExporting
    ) return;

    setIsExporting(true);
    setExportStatus('exporting');
    try {
      const { buildNamecardPdf } = await import('./namecardPdf');
      const pdfBytes = await buildNamecardPdf({
        frontFile,
        backFile,
        fontFile,
        participants,
        adjustments,
      });
      const downloadUrl = URL.createObjectURL(
        new Blob([pdfBytes], { type: 'application/pdf' }),
      );
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = 'moimio-namecards.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      setExportStatus('success');
    } catch (error) {
      console.error('Unable to generate namecard print PDF', error);
      setExportStatus('error');
    } finally {
      setIsExporting(false);
    }
  };

  const printPreviewParticipants = participants.slice(0, NAMES_PER_PAGE * 2);
  const printPages = Array.from(
    { length: Math.ceil(printPreviewParticipants.length / NAMES_PER_PAGE) },
    (_, index) => {
      const pageParticipants = printPreviewParticipants.slice(
        index * NAMES_PER_PAGE,
        (index + 1) * NAMES_PER_PAGE,
      );
      return [
        { key: `${index}-front`, page: index * 2 + 1, participants: pageParticipants, side: 'front' },
        { key: `${index}-back`, page: index * 2 + 2, participants: pageParticipants, side: 'back' },
      ];
    },
  ).flat();

  return (
    <section className="mt-4 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading font-bold text-xl" style={{ color: 'var(--text-primary)' }}>
            {t('namecards.title')}
          </h2>
          <p className="text-sm mt-1 max-w-2xl" style={{ color: 'var(--text-muted)' }}>
            {t('namecards.intro')}
          </p>
        </div>
      </header>

      <div className="grid md:grid-cols-3 gap-3">
        {[
          {
            title: t('namecards.front_pdf'),
            placeholder: t('namecards.select_pdf'),
            accept: 'application/pdf,.pdf',
            file: frontFile,
            setFile: setFrontFile,
          },
          {
            title: t('namecards.back_pdf'),
            placeholder: t('namecards.select_pdf'),
            accept: 'application/pdf,.pdf',
            file: backFile,
            setFile: setBackFile,
          },
          {
            title: t('namecards.font_file'),
            placeholder: t('namecards.select_font'),
            accept: '.ttf,.otf,font/ttf,font/otf',
            file: fontFile,
            setFile: setFontFile,
          },
        ].map(({ title, placeholder, accept, file, setFile }) => (
          <label key={title}
            className="card-surface-solid rounded-xl border p-4 flex flex-col gap-2 cursor-pointer"
            style={{ borderColor: 'var(--card-border)' }}>
            <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {title}
            </span>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {file?.name || placeholder}
            </span>
            <input type="file" accept={accept}
              onChange={event => {
                setFile(event.target.files?.[0] || null);
                setExportStatus('');
              }}
              className="block w-full text-xs" />
          </label>
        ))}
      </div>
      {fontPreviewStatus === 'loading' && (
        <p role="status" className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {t('namecards.font_loading')}
        </p>
      )}
      {fontPreviewStatus === 'error' && (
        <p role="alert" className="text-xs" style={{ color: 'var(--alert-burgundy)' }}>
          {t('namecards.font_error')}
        </p>
      )}

      <section className="rounded-xl border p-3 sm:p-5"
        style={{ borderColor: 'var(--card-border)', background: 'var(--card-bg)' }}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {t('namecards.preview')}
            </h3>
            <span className="text-xs" style={{ color: 'var(--text-subtle)' }}>
              {participant
                ? t('namecards.page_count', { page: pageNumber, total: totalPages })
                : t('namecards.no_participants')}
            </span>
          </div>
          <div className="inline-flex rounded-lg border p-0.5"
            style={{ borderColor: 'var(--card-border)' }}>
            {['front', 'back'].map(value => (
              <button key={value} type="button" onClick={() => setSide(value)}
                aria-pressed={side === value}
                className="text-xs font-semibold rounded-md px-3 py-1.5"
                style={side === value
                  ? { background: 'var(--io-accent)', color: 'var(--on-accent)' }
                  : { color: 'var(--text-muted)' }}>
                {t(`namecards.${value}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid lg:grid-cols-[minmax(0,1.3fr)_minmax(250px,0.7fr)] gap-5 items-start">
          <div className="space-y-3">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {t('namecards.preview_help')}
            </p>
            <div role="img"
              aria-label={`DIN A4 ${t('namecards.preview')} ${t(`namecards.${side}`)}`}
              className="relative mx-auto aspect-[210/297] overflow-hidden border shadow-md"
              style={{
                width: 'min(100%, 420px, 48vh)',
                borderColor: '#cbd5e1',
                containerType: 'inline-size',
                background: artworkFile ? '#fff' : '#f8f5ed',
              }}>
              <span className="absolute right-2 top-2 z-20 rounded bg-white/80 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide"
                style={{ color: 'rgba(25,50,74,.58)' }}>
                DIN A4 · 210 × 297 mm
              </span>
              <PdfArtwork file={artworkFile} t={t} />
              {!artworkFile && (
                <>
                  <span aria-hidden="true"
                    className="absolute left-1/2 top-[7%] z-10 h-[86%] w-[0.5%] -translate-x-1/2 bg-slate-800" />
                  <span aria-hidden="true"
                    className="absolute left-[7%] top-1/2 z-10 h-[0.5%] w-[86%] -translate-y-1/2 bg-slate-800" />
                </>
              )}
              {side === 'front' && pageParticipants.map((person, index) => {
                const personAdjustment = adjustments[person.id] || DEFAULT_ADJUSTMENT;
                const column = index % 2;
                const row = Math.floor(index / 2);
                const isSelected = person.id === activeId;

                return (
                  <div key={person.id}
                    className="absolute z-10 flex h-1/2 w-1/2 items-center justify-center text-center"
                    style={{
                      left: `${column * 50}%`,
                      top: `${row * 50}%`,
                      outline: isSelected ? '1px dashed rgba(37, 99, 235, .55)' : 'none',
                      outlineOffset: '-4px',
                    }}>
                    <div className="flex w-full max-w-full flex-col items-center justify-center overflow-hidden px-[5%] font-heading font-bold leading-tight"
                      style={{
                        color: '#19324a',
                        transform: `translate(${personAdjustment.x / 4.2}cqw, ${personAdjustment.y / 4.2}cqw)`,
                        fontSize: `clamp(8px, ${Math.min(7, 3.4 * personAdjustment.scale / 100)}cqw, 42px)`,
                        fontFamily: previewFontFamily || undefined,
                        fontWeight: previewFontFamily ? 400 : undefined,
                        gap: '0.12em',
                      }}>
                      <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">
                        {person.first_name}
                      </span>
                      <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">
                        {person.last_name}
                      </span>
                    </div>
                  </div>
                );
              })}
              {artworkFile && (
                <span className="absolute bottom-2 left-2 z-20 rounded bg-white/85 px-1.5 py-0.5 text-[9px]"
                  style={{ color: 'var(--text-muted)' }}>
                  {artworkFile.name}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" disabled={!participants.length}
                onClick={() => moveParticipant(-1)}
                className="text-xs font-semibold px-3 py-2 rounded-lg border disabled:opacity-40"
                style={{ borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}>
                ← {t('namecards.previous')}
              </button>
              <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                {t('namecards.participant')}
                <select value={activeId} disabled={!participants.length}
                  onChange={event => { setSelectedId(event.target.value); setSide('front'); }}
                  className="rounded-lg border bg-transparent px-2 py-1.5 max-w-[220px]"
                  style={{ borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}>
                  {participants.map(person => (
                    <option key={person.id} value={person.id}>{getName(person)}</option>
                  ))}
                </select>
              </label>
              <button type="button" disabled={!participants.length}
                onClick={() => moveParticipant(1)}
                className="text-xs font-semibold px-3 py-2 rounded-lg border disabled:opacity-40"
                style={{ borderColor: 'var(--card-border)', color: 'var(--text-primary)' }}>
                {t('namecards.next')} →
              </button>
            </div>
          </div>

          <aside className="rounded-xl border p-4 space-y-4"
            style={{ borderColor: 'var(--card-border)', background: 'var(--app-bg)' }}>
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {t('namecards.alignment')}
              </h3>
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                {t('namecards.alignment_help')}
              </p>
            </div>
            {[
              { key: 'x', label: t('namecards.horizontal'), min: -60, max: 60, suffix: 'px' },
              { key: 'y', label: t('namecards.vertical'), min: -50, max: 50, suffix: 'px' },
              { key: 'scale', label: t('namecards.name_size'), min: 65, max: 125, suffix: '%' },
            ].map(control => (
              <label key={control.key} className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                <span className="flex justify-between mb-1">
                  <span>{control.label}</span>
                  <span>{adjustment[control.key]}{control.suffix}</span>
                </span>
                <input aria-label={control.label} type="range"
                  min={control.min} max={control.max} value={adjustment[control.key]}
                  onChange={event => changeAdjustment(control.key, event.target.value)}
                  disabled={!participant}
                  className="w-full accent-steel-blue disabled:opacity-40" />
              </label>
            ))}
            <button type="button" onClick={resetAdjustment} disabled={!participant}
              className="text-xs font-semibold hover:underline disabled:opacity-40"
              style={{ color: 'var(--io-accent)' }}>
              {t('namecards.reset_alignment')}
            </button>
          </aside>
        </div>
      </section>

      <section className="rounded-xl border p-4"
        style={{ borderColor: 'var(--card-border)', background: 'var(--card-bg)' }}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {t('namecards.print_order')}
            </h3>
            <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
              {t('namecards.print_order_help', { count: participants.length })}
            </p>
          </div>
          <button type="button"
            disabled={
              !frontFile
              || !backFile
              || !fontFile
              || fontPreviewStatus !== 'ready'
              || !participants.length
              || isExporting
            }
            onClick={handleExport}
            className="text-xs font-semibold px-3 py-2 rounded-lg bg-steel-blue text-white disabled:opacity-50 disabled:cursor-not-allowed">
            {t(isExporting ? 'namecards.exporting' : 'namecards.export')}
          </button>
        </div>
        {exportStatus && (
          <p role={exportStatus === 'error' ? 'alert' : 'status'}
            className="mb-3 text-xs"
            style={{ color: exportStatus === 'error' ? 'var(--alert-burgundy)' : 'var(--text-muted)' }}>
            {t(`namecards.export_${exportStatus}`)}
          </p>
        )}
        {participants.length ? (
          <ol className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {printPages.map(page => (
              <li key={page.key}
                className="flex items-center gap-2 rounded-lg border p-2 text-xs"
                style={{ borderColor: 'var(--card-border)', color: 'var(--text-muted)' }}>
                <span className="font-mono font-semibold" style={{ color: 'var(--text-subtle)' }}>
                  {page.page}
                </span>
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {t(`namecards.${page.side}`)}
                </span>
                <span className="truncate">
                  {page.side === 'front'
                    ? page.participants.map(getName).join(', ')
                    : t('namecards.no_name_on_back')}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {t('namecards.no_participants')}
          </p>
        )}
        {participants.length > printPreviewParticipants.length && (
          <p className="text-xs mt-2" style={{ color: 'var(--text-subtle)' }}>
            {t('namecards.more_pages', { count: participants.length - printPreviewParticipants.length })}
          </p>
        )}
      </section>
    </section>
  );
}
