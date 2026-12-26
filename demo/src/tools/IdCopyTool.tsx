import { useEffect, useRef, useState } from 'react';
import { CreditCard, Download, FileUp, RotateCcw, Sparkles } from 'lucide-react';
import { createSmartToolsEngine, type SmartToolsEngine } from '../../../src/engine.js';
import { buildIdCopyPdf, type IdCardSideInput } from '../../../src/studio/id-copy.js';
import type { IdCopyLayoutMode, StudioOrientation, StudioPaperSize } from '../../../src/studio/types.js';
import { PdfPreviewPane } from '../components/PdfPreviewPane.js';
import { StageProgress, type StageStep } from '../components/StageProgress.js';

const STEPS: StageStep[] = [
  { id: 'detect', label: 'Detecting card boundaries & orientation' },
  { id: 'enhance', label: 'Applying ID-safe colour preservation' },
  { id: 'layout', label: 'Arranging proportional sheet layout' },
  { id: 'export', label: 'Print-ready ID Copy PDF ready' },
];

interface SideState {
  file: File;
  url: string;
  processed?: IdCardSideInput;
  note?: string;
}

export function IdCopyTool() {
  const frontRef = useRef<HTMLInputElement | null>(null);
  const backRef = useRef<HTMLInputElement | null>(null);
  const engineRef = useRef<SmartToolsEngine | null>(null);

  const [front, setFront] = useState<SideState | null>(null);
  const [back, setBack] = useState<SideState | null>(null);
  const [layout, setLayout] = useState<IdCopyLayoutMode>('side-by-side');
  const [paperSize, setPaperSize] = useState<StudioPaperSize>('A4');
  const [orientation, setOrientation] = useState<StudioOrientation>('portrait');
  const [copies, setCopies] = useState(1);
  const [showBorder, setShowBorder] = useState(false);
  const [showCutGuides, setShowCutGuides] = useState(true);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const eng = createSmartToolsEngine({
      assets: { opencvJsUrl: './smart-tools/opencv.js', workerUrl: './smart-tools/geometry.worker.js' },
    });
    engineRef.current = eng;
    return () => eng.dispose();
  }, []);

  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);

  const setSideFile = (which: 'front' | 'back', f: File | undefined) => {
    if (!f) return;
    const next: SideState = { file: f, url: URL.createObjectURL(f) };
    if (which === 'front') setFront(next);
    else setBack(next);
    setPdfBlob(null);
    setPdfUrl(null);
    setError(null);
    setActiveStep(-1);
  };

  const processSide = async (side: SideState): Promise<IdCardSideInput> => {
    if (!engineRef.current) throw new Error('Engine unavailable');
    const res = await engineRef.current.improveDocument(side.file);
    const chosen = res.variants?.enhanced?.available
      ? res.variants.enhanced
      : res.variants?.normal?.available
        ? res.variants.normal
        : null;
    if (chosen) {
      return {
        blob: chosen.blob,
        mimeType: chosen.mimeType,
        width: chosen.width,
        height: chosen.height,
      };
    }
    return {
      blob: res.previewBlob,
      mimeType: res.previewMimeType,
      width: res.previewWidth,
      height: res.previewHeight,
    };
  };

  const generate = async () => {
    setBusy(true);
    setError(null);
    setActiveStep(0);
    try {
      const fProc = front && (layout !== 'back-only') ? await processSide(front) : null;
      const bProc = back && (layout !== 'front-only') ? await processSide(back) : null;
      setActiveStep(2);
      const built = await buildIdCopyPdf(fProc, bProc, {
        layout,
        paperSize,
        orientation,
        copies,
        showBorder,
        showCutGuides,
      });
      setPdfBlob(built.pdfBlob);
      setPdfUrl(URL.createObjectURL(built.pdfBlob));
      setActiveStep(STEPS.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build ID copy sheet.');
      setActiveStep(-1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="st-workspace">
      <div className="st-panel">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginBottom: 16 }}>
          <div className="st-dropzone" style={{ padding: 18 }} onClick={() => frontRef.current?.click()}>
            {front ? (
              <img src={front.url} alt="Front side" style={{ width: '100%', maxHeight: 170, objectFit: 'contain', borderRadius: 8 }} />
            ) : (
              <>
                <div className="st-dropzone-icon"><CreditCard size={20} /></div>
                <h2 style={{ fontSize: 15 }}>Front side</h2>
                <p style={{ marginBottom: 8 }}>JPEG or PNG</p>
                <span className="st-btn st-btn-sm"><FileUp size={14} /> Upload</span>
              </>
            )}
            <input ref={frontRef} type="file" accept="image/jpeg,image/png" className="st-hidden-input" onChange={(e) => setSideFile('front', e.target.files?.[0])} />
          </div>

          <div className="st-dropzone" style={{ padding: 18 }} onClick={() => backRef.current?.click()}>
            {back ? (
              <img src={back.url} alt="Back side" style={{ width: '100%', maxHeight: 170, objectFit: 'contain', borderRadius: 8 }} />
            ) : (
              <>
                <div className="st-dropzone-icon"><CreditCard size={20} /></div>
                <h2 style={{ fontSize: 15 }}>Back side</h2>
                <p style={{ marginBottom: 8 }}>JPEG or PNG</p>
                <span className="st-btn st-btn-sm"><FileUp size={14} /> Upload</span>
              </>
            )}
            <input ref={backRef} type="file" accept="image/jpeg,image/png" className="st-hidden-input" onChange={(e) => setSideFile('back', e.target.files?.[0])} />
          </div>
        </div>

        {pdfBlob && <PdfPreviewPane blob={pdfBlob} title="ID Copy Print Sheet Preview" />}
      </div>

      <div className="st-panel">
        <h3>ID Copy Layout</h3>
        {error && <div className="st-alert st-alert-err">{error}</div>}
        <div className="st-field">
          <label>Arrangement</label>
          <div className="st-seg" role="group" aria-label="ID layout">
            <button type="button" aria-pressed={layout === 'side-by-side'} onClick={() => setLayout('side-by-side')}>Side by side</button>
            <button type="button" aria-pressed={layout === 'vertical'} onClick={() => setLayout('vertical')}>Vertical</button>
            <button type="button" aria-pressed={layout === 'front-only'} onClick={() => setLayout('front-only')}>Front only</button>
            <button type="button" aria-pressed={layout === 'back-only'} onClick={() => setLayout('back-only')}>Back only</button>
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
          <label>Copies per sheet ({copies})</label>
          <input type="range" min={1} max={4} value={copies} onChange={(e) => setCopies(Number(e.target.value))} />
        </div>
        <div className="st-btn-row" style={{ marginBottom: 14, fontSize: 13 }}>
          <label><input type="checkbox" checked={showCutGuides} onChange={(e) => setShowCutGuides(e.target.checked)} /> Cut guides</label>
          <label><input type="checkbox" checked={showBorder} onChange={(e) => setShowBorder(e.target.checked)} /> Border</label>
        </div>

        {activeStep >= 0 && <StageProgress steps={STEPS} activeIndex={activeStep} failed={Boolean(error)} />}

        <div className="st-btn-row">
          <button type="button" className="st-btn st-btn-primary st-btn-full-mobile" disabled={busy} onClick={() => void generate()}>
            <Sparkles size={16} /> {busy ? 'Preparing…' : 'Create ID Copy PDF'}
          </button>
          {pdfUrl && (
            <a href={pdfUrl} download="id-copy-sheet.pdf" className="st-btn st-btn-primary st-btn-full-mobile">
              <Download size={16} /> Download PDF
            </a>
          )}
          {(front || back) && (
            <button type="button" className="st-btn" onClick={() => { setFront(null); setBack(null); setPdfBlob(null); setPdfUrl(null); setError(null); setActiveStep(-1); }}>
              <RotateCcw size={15} /> Reset
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
