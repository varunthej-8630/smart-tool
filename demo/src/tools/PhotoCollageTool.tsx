import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Download, FileUp, Grid3X3, RotateCcw, Trash2 } from 'lucide-react';
import { buildPhotoCollagePdf } from '../../../src/studio/photo-collage.js';
import { getCollageGrid } from '../../../src/studio/print-layout.js';
import type { CollageFitMode, CollagePhotoInput, CollagePreset, StudioOrientation, StudioPaperSize } from '../../../src/studio/types.js';
import { PdfPreviewPane } from '../components/PdfPreviewPane.js';
import { StageProgress, type StageStep } from '../components/StageProgress.js';

interface UiPhoto extends CollagePhotoInput {
  url: string;
}

const PRESETS: CollagePreset[] = [2, 4, 6, 8, 9, 12];
const STEPS: StageStep[] = [
  { id: 'arrange', label: 'Arranging automatic print grid' },
  { id: 'embed', label: 'Embedding high-quality photos' },
  { id: 'ready', label: 'Print-ready PDF generated' },
];

export function PhotoCollageTool() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [photos, setPhotos] = useState<UiPhoto[]>([]);
  const [preset, setPreset] = useState<CollagePreset>(4);
  const [fitMode, setFitMode] = useState<CollageFitMode>('fit');
  const [paperSize, setPaperSize] = useState<StudioPaperSize>('A4');
  const [orientation, setOrientation] = useState<StudioOrientation>('portrait');
  const [marginPt, setMarginPt] = useState(20);
  const [spacingPt, setSpacingPt] = useState(12);
  const [showBorder, setShowBorder] = useState(false);
  const [showCutGuides, setShowCutGuides] = useState(true);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    setError(null);
    const added: UiPhoto[] = [];
    for (const f of Array.from(list)) {
      if (!/^image\/(jpeg|png|webp)$/i.test(f.type) && !/\.(jpe?g|png|webp)$/i.test(f.name)) {
        setError(`Skipped unsupported file "${f.name}". Use JPEG, PNG, or WebP.`);
        continue;
      }
      try {
        const bmp = await createImageBitmap(f);
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          name: f.name,
          blob: f,
          mimeType: f.type || 'image/jpeg',
          width: bmp.width,
          height: bmp.height,
          url: URL.createObjectURL(f),
        });
        bmp.close();
      } catch {
        setError(`Could not decode "${f.name}".`);
      }
    }
    setPhotos((prev) => [...prev, ...added]);
    setPdfBlob(null);
    setPdfUrl(null);
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= photos.length || from === to) return;
    setPhotos((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item!);
      return next;
    });
    setPdfBlob(null);
    setPdfUrl(null);
  };

  const exportPdf = async () => {
    if (photos.length === 0) return;
    setBusy(true);
    setError(null);
    setActiveStep(0);
    try {
      setActiveStep(1);
      const res = await buildPhotoCollagePdf(photos, {
        preset, fitMode, paperSize, orientation, marginPt, spacingPt, showBorder, showCutGuides,
      });
      setPdfBlob(res.pdfBlob);
      setPdfUrl(URL.createObjectURL(res.pdfBlob));
      setActiveStep(STEPS.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to build photo sheet.');
      setActiveStep(-1);
    } finally {
      setBusy(false);
    }
  };

  const grid = getCollageGrid(preset, orientation === 'landscape');

  return (
    <div className="st-workspace">
      <div className="st-panel">
        <div className="st-dropzone" style={{ padding: 20, marginBottom: 14 }} onClick={() => inputRef.current?.click()}>
          <div className="st-btn-row st-btn-row-center">
            <Grid3X3 size={20} color="var(--st-accent)" />
            <strong>Add photos (JPEG, PNG, WebP)</strong>
            <span className="st-btn st-btn-sm st-btn-primary"><FileUp size={14} /> Browse</span>
          </div>
          <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="st-hidden-input" onChange={(e) => void addFiles(e.target.files)} />
        </div>

        {photos.length > 0 && (
          <>
            <h3 style={{ marginBottom: 8 }}>Live Grid Preview ({grid.cols}×{grid.rows} · {Math.ceil(photos.length / preset)} page(s))</h3>
            <div className="st-collage-preview" style={{ gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`, gap: Math.max(2, spacingPt / 2), padding: Math.max(6, marginPt / 2) }}>
              {photos.slice(0, preset).map((p) => (
                <div key={p.id} className="st-collage-cell" style={{ border: showBorder ? '1px solid #cbd5e1' : 'none' }}>
                  <img src={p.url} alt={p.name} style={{ objectFit: fitMode === 'crop' ? 'cover' : 'contain' }} />
                </div>
              ))}
            </div>

            <h3 style={{ marginTop: 16 }}>Reorder / Remove ({photos.length} photos)</h3>
            <div className="st-thumb-grid">
              {photos.map((p, idx) => (
                <div
                  key={p.id}
                  className="st-thumb-card"
                  draggable
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => { if (dragIdx !== null) move(dragIdx, idx); setDragIdx(null); }}
                >
                  <img src={p.url} alt={p.name} />
                  <div className="st-thumb-meta">#{idx + 1} · {p.width}×{p.height}</div>
                  <div className="st-thumb-actions">
                    <button type="button" className="st-btn st-btn-sm" aria-label="Move left" disabled={idx === 0} onClick={() => move(idx, idx - 1)}><ArrowLeft size={13} /></button>
                    <button type="button" className="st-btn st-btn-sm" aria-label="Move right" disabled={idx === photos.length - 1} onClick={() => move(idx, idx + 1)}><ArrowRight size={13} /></button>
                    <button type="button" className="st-btn st-btn-sm st-btn-danger" aria-label="Remove" onClick={() => { URL.revokeObjectURL(p.url); setPhotos((prev) => prev.filter((x) => x.id !== p.id)); }}><Trash2 size={13} /></button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {pdfBlob && <div style={{ marginTop: 16 }}><PdfPreviewPane blob={pdfBlob} title="Generated Photo Sheet PDF" /></div>}
      </div>

      <div className="st-panel">
        <h3>Sheet Settings</h3>
        {error && <div className="st-alert st-alert-err">{error}</div>}
        <div className="st-field">
          <label>Photos per sheet</label>
          <div className="st-seg">
            {PRESETS.map((n) => (
              <button key={n} type="button" aria-pressed={preset === n} onClick={() => setPreset(n)}>{n}</button>
            ))}
          </div>
        </div>
        <div className="st-field">
          <label>Photo Fit</label>
          <div className="st-seg">
            <button type="button" aria-pressed={fitMode === 'fit'} onClick={() => setFitMode('fit')}>Fit (No crop)</button>
            <button type="button" aria-pressed={fitMode === 'crop'} onClick={() => setFitMode('crop')}>Fill (Crop)</button>
          </div>
        </div>
        <div className="st-field">
          <label>Paper Size</label>
          <select className="st-select" value={paperSize} onChange={(e) => setPaperSize(e.target.value as StudioPaperSize)}>
            <option value="A4">A4</option>
            <option value="A3">A3</option>
            <option value="Letter">Letter</option>
            <option value="Legal">Legal</option>
          </select>
        </div>
        <div className="st-field">
          <label>Orientation</label>
          <div className="st-seg">
            <button type="button" aria-pressed={orientation === 'portrait'} onClick={() => setOrientation('portrait')}>Portrait</button>
            <button type="button" aria-pressed={orientation === 'landscape'} onClick={() => setOrientation('landscape')}>Landscape</button>
          </div>
        </div>
        <div className="st-field">
          <label>Margin: {marginPt} pt</label>
          <input type="range" min={8} max={48} value={marginPt} onChange={(e) => setMarginPt(Number(e.target.value))} />
        </div>
        <div className="st-field">
          <label>Spacing: {spacingPt} pt</label>
          <input type="range" min={4} max={32} value={spacingPt} onChange={(e) => setSpacingPt(Number(e.target.value))} />
        </div>
        <div className="st-btn-row" style={{ marginBottom: 14, fontSize: 13 }}>
          <label><input type="checkbox" checked={showCutGuides} onChange={(e) => setShowCutGuides(e.target.checked)} /> Cut guides</label>
          <label><input type="checkbox" checked={showBorder} onChange={(e) => setShowBorder(e.target.checked)} /> Borders</label>
        </div>

        {activeStep >= 0 && <StageProgress steps={STEPS} activeIndex={activeStep} failed={Boolean(error)} />}

        <div className="st-btn-row">
          <button type="button" className="st-btn st-btn-primary st-btn-full-mobile" disabled={busy || photos.length === 0} onClick={() => void exportPdf()}>
            {busy ? 'Generating…' : 'Export Photo Sheet PDF'}
          </button>
          {pdfUrl && (
            <a href={pdfUrl} download={`photo-sheet-${preset}up.pdf`} className="st-btn st-btn-primary st-btn-full-mobile">
              <Download size={16} /> Download PDF
            </a>
          )}
          {photos.length > 0 && (
            <button type="button" className="st-btn" onClick={() => { photos.forEach((p) => URL.revokeObjectURL(p.url)); setPhotos([]); setPdfBlob(null); setPdfUrl(null); setActiveStep(-1); }}>
              <RotateCcw size={15} /> Reset
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
