import { useEffect, useRef, useState } from 'react';
import { Camera, Download, FileUp, RotateCcw, ScanLine, ShieldAlert, Sparkles } from 'lucide-react';
import { createSmartToolsEngine, type SmartToolsEngine } from '../../../src/engine.js';
import type { ImproveResult, ScanFilterMode } from '../../../src/types.js';
import { imagesToPdf } from '../../../src/studio/pdf-utilities.js';
import { ComparisonWipe } from '../components/ComparisonWipe.js';
import { PdfPreviewPane } from '../components/PdfPreviewPane.js';
import { StageProgress, type StageStep } from '../components/StageProgress.js';

const SCAN_STEPS: StageStep[] = [
  { id: 'validate', label: 'Validating & preparing image' },
  { id: 'load', label: 'Loading local OpenCV engine' },
  { id: 'detect', label: 'Detecting edges, perspective & orientation' },
  { id: 'enhance', label: 'Building Normal & Enhanced scans' },
  { id: 'pdf', label: 'Preparing print-ready PDF' },
];

function fmtBytes(b: number): string {
  return b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`;
}

export function SmartScannerTool() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const camRef = useRef<HTMLInputElement | null>(null);
  const engineRef = useRef<SmartToolsEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [origUrl, setOrigUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [result, setResult] = useState<ImproveResult | null>(null);
  const [filter, setFilter] = useState<ScanFilterMode>('enhanced');
  const [viewMode, setViewMode] = useState<'wipe' | 'side' | 'pdf'>('wipe');
  const [activeStep, setActiveStep] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [keptOriginal, setKeptOriginal] = useState(false);
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [batchPdfBlob, setBatchPdfBlob] = useState<Blob | null>(null);
  const [batchPdfUrl, setBatchPdfUrl] = useState<string | null>(null);

  useEffect(() => {
    const eng = createSmartToolsEngine({
      assets: { opencvJsUrl: './smart-tools/opencv.js', workerUrl: './smart-tools/geometry.worker.js' },
      idleTerminateMs: 60_000,
    });
    engineRef.current = eng;
    return () => {
      abortRef.current?.abort();
      eng.dispose();
    };
  }, []);

  useEffect(() => {
    if (!file) { setOrigUrl(null); return; }
    const u = URL.createObjectURL(file);
    setOrigUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  useEffect(() => () => { if (batchPdfUrl) URL.revokeObjectURL(batchPdfUrl); }, [batchPdfUrl]);

  const resetAll = () => {
    abortRef.current?.abort();
    setFile(null);
    setResult(null);
    setPreviewUrl(null);
    setPdfUrl(null);
    setPdfBlob(null);
    setBatchFiles([]);
    setBatchPdfBlob(null);
    setBatchPdfUrl(null);
    setActiveStep(-1);
    setError(null);
    setBusy(false);
    setKeptOriginal(false);
  };

  const handleFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const arr = Array.from(list);
    setResult(null);
    setPreviewUrl(null);
    setPdfUrl(null);
    setPdfBlob(null);
    setBatchPdfBlob(null);
    setBatchPdfUrl(null);
    setError(null);
    setKeptOriginal(false);
    setActiveStep(-1);
    if (arr.length === 1) {
      setBatchFiles([]);
      setFile(arr[0]!);
    } else {
      setFile(arr[0]!);
      setBatchFiles(arr);
    }
  };

  const runScan = async () => {
    if (!file || !engineRef.current) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setError(null);
    setKeptOriginal(false);
    setActiveStep(0);

    try {
      const res = await engineRef.current.improveDocument(file, {
        signal: ctrl.signal,
        onProgress: (stage) => {
          const map: Record<string, number> = {
            validating: 0,
            normalizing: 0,
            'loading-engine': 1,
            detecting: 2,
            enhancing: 3,
            'building-pdf': 4,
          };
          setActiveStep(map[stage] ?? 2);
        },
      });
      setResult(res);
      const defFilter: ScanFilterMode = res.variants?.enhanced?.available ? 'enhanced' : 'normal';
      setFilter(defFilter);
      const activeBlob =
        defFilter === 'normal' && res.variants?.normal?.available
          ? res.variants.normal.blob
          : res.variants?.enhanced?.available
            ? res.variants.enhanced.blob
            : res.previewBlob;
      setPreviewUrl(URL.createObjectURL(activeBlob));
      setPdfBlob(res.pdfBlob);
      setPdfUrl(res.pdfBlob ? URL.createObjectURL(res.pdfBlob) : null);
      setActiveStep(SCAN_STEPS.length);
      setViewMode(res.confidence.cropApplied || res.confidence.enhancementApplied ? 'wipe' : 'pdf');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process document.');
      setActiveStep(-1);
    } finally {
      setBusy(false);
    }
  };

  const runBatchPdf = async () => {
    if (batchFiles.length === 0 || !engineRef.current) return;
    setBusy(true);
    setError(null);
    setActiveStep(2);
    try {
      const imgs: Array<{ bytes: Uint8Array; mimeType: string; width: number; height: number }> = [];
      for (const f of batchFiles) {
        const res = await engineRef.current.improveDocument(f);
        const target = res.variants?.enhanced?.available
          ? res.variants.enhanced
          : res.variants?.normal?.available
            ? res.variants.normal
            : { blob: f, mimeType: (f.type === 'image/png' ? 'image/png' : 'image/jpeg') as 'image/jpeg' | 'image/png', width: res.previewWidth, height: res.previewHeight };
        imgs.push({
          bytes: new Uint8Array(await target.blob.arrayBuffer()),
          mimeType: target.mimeType,
          width: target.width,
          height: target.height,
        });
      }
      setActiveStep(4);
      const merged = await imagesToPdf(imgs, { paperSize: 'A4', orientation: 'auto', marginPt: 18 });
      setBatchPdfBlob(merged.pdfBlob);
      setBatchPdfUrl(URL.createObjectURL(merged.pdfBlob));
      setActiveStep(SCAN_STEPS.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch scan failed.');
    } finally {
      setBusy(false);
    }
  };

  const switchFilter = async (mode: ScanFilterMode) => {
    if (!result?.variants || !engineRef.current) return;
    const variant = mode === 'normal' ? result.variants.normal : result.variants.enhanced;
    if (!variant?.available) return;
    setFilter(mode);
    setPreviewUrl(URL.createObjectURL(variant.blob));
    // Lazy PDF build from already-encoded variant — ZERO OpenCV re-runs!
    const built = await engineRef.current.buildPdfFromVariant(variant);
    setPdfBlob(built.pdfBlob);
    setPdfUrl(URL.createObjectURL(built.pdfBlob));
  };

  const hasBoth = Boolean(result?.variants?.normal?.available && result?.variants?.enhanced?.available);

  return (
    <div className="st-workspace">
      <div className="st-panel">
        {!file && (
          <div
            className={`st-dropzone ${drag ? 'st-dropzone-active' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
            onClick={() => inputRef.current?.click()}
          >
            <div className="st-dropzone-icon"><ScanLine size={24} /></div>
            <h2>Select a document photo</h2>
            <p>JPEG or PNG — notebooks, A4 papers, receipts, certificates, or laminated ID cards. Multiple images export as one PDF.</p>
            <div className="st-btn-row st-btn-row-center" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="st-btn st-btn-primary" onClick={() => inputRef.current?.click()}>
                <FileUp size={16} /> Choose image(s)
              </button>
              <button type="button" className="st-btn" onClick={() => camRef.current?.click()}>
                <Camera size={16} /> Take photo
              </button>
            </div>
            <input ref={inputRef} type="file" accept="image/jpeg,image/png" multiple className="st-hidden-input" onChange={(e) => handleFiles(e.target.files)} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" className="st-hidden-input" onChange={(e) => handleFiles(e.target.files)} />
          </div>
        )}

        {file && !result && (
          <div className="st-scan-wrap">
            {origUrl && <img src={origUrl} alt="Selected document" style={{ width: '100%', maxHeight: 500, objectFit: 'contain', display: 'block' }} />}
            {busy && <div className="st-scan-sweep" aria-hidden="true" />}
            {!busy && result === null && (
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} aria-hidden="true">
                <path d="M4,14 L4,4 L14,4 M86,4 L96,4 L96,14 M96,86 L96,96 L86,96 M14,96 L4,96 L4,86" fill="none" stroke="rgba(129,140,248,0.85)" strokeWidth="1.2" />
              </svg>
            )}
          </div>
        )}

        {result && !keptOriginal && (
          <>
            <div className="st-btn-row" style={{ marginBottom: 12, justifyContent: 'space-between' }}>
              {hasBoth && (
                <div className="st-seg" style={{ width: 210 }} role="group" aria-label="Scan filter">
                  <button type="button" aria-pressed={filter === 'normal'} onClick={() => void switchFilter('normal')}>Normal</button>
                  <button type="button" aria-pressed={filter === 'enhanced'} onClick={() => void switchFilter('enhanced')}>Enhanced</button>
                </div>
              )}
              <div className="st-seg" style={{ width: 276 }} role="group" aria-label="Preview view">
                <button type="button" aria-pressed={viewMode === 'wipe'} onClick={() => setViewMode('wipe')}>Wipe</button>
                <button type="button" aria-pressed={viewMode === 'side'} onClick={() => setViewMode('side')}>Side</button>
                <button type="button" aria-pressed={viewMode === 'pdf'} onClick={() => setViewMode('pdf')}>PDF</button>
              </div>
            </div>

            {viewMode === 'wipe' && origUrl && previewUrl && (
              <ComparisonWipe
                beforeUrl={origUrl}
                afterUrl={previewUrl}
                beforeLabel="Original"
                afterLabel={filter === 'normal' ? 'Normal scan' : 'Enhanced scan'}
              />
            )}
            {viewMode === 'side' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                {origUrl && <img src={origUrl} alt="Original" style={{ width: '100%', maxHeight: 460, objectFit: 'contain', background: 'var(--st-surface-2)', borderRadius: 10 }} />}
                {previewUrl && <img src={previewUrl} alt="Scanned result" style={{ width: '100%', maxHeight: 460, objectFit: 'contain', background: '#fff', borderRadius: 10, border: '1px solid var(--st-accent)' }} />}
              </div>
            )}
            {viewMode === 'pdf' && <PdfPreviewPane blob={batchPdfBlob ?? pdfBlob} title="Print-ready PDF preview" />}
          </>
        )}

        {keptOriginal && origUrl && (
          <div>
            <div className="st-alert st-alert-info">Original file kept unchanged. No automatic replacement occurred.</div>
            <img src={origUrl} alt="Original kept unchanged" style={{ width: '100%', maxHeight: 460, objectFit: 'contain', borderRadius: 10 }} />
          </div>
        )}
      </div>

      <div className="st-panel">
        <h3>Scanner Controls</h3>
        {error && (
          <div className="st-alert st-alert-err">
            <ShieldAlert size={16} />
            <span>{error}</span>
          </div>
        )}

        {file && (
          <div className="st-stats-grid">
            <div className="st-stat"><span>Input</span><strong>{fmtBytes(file.size)}</strong></div>
            {result?.pdfMeta && <div className="st-stat"><span>Output PDF</span><strong>{fmtBytes(result.pdfMeta.pdfBytes)}</strong></div>}
            {result && <div className="st-stat"><span>Profile</span><strong>{result.enhancementProfile ?? 'none'}</strong></div>}
            {batchFiles.length > 1 && <div className="st-stat"><span>Batch</span><strong>{batchFiles.length} pages</strong></div>}
          </div>
        )}

        {result && (
          <div className={`st-alert ${result.confidence.cropApplied ? 'st-alert-ok' : 'st-alert-warn'}`}>
            <span>
              {result.confidence.cropApplied
                ? `Document cropped & straightened${result.diagnostics?.orientation?.applied ? ` (rotated ${result.diagnostics.orientation.rotationDeg}°)` : ''}. Switch Normal / Enhanced without rerunning detection.`
                : result.status === 'already_good'
                  ? 'This document already looks clean and readable.'
                  : 'Reliable document boundary was not detected; original framing was preserved safely.'}
            </span>
          </div>
        )}

        {result?.warnings.some((w) => w.code === 'ORIENTATION_UNVERIFIED') && (
          <div className="st-alert st-alert-info">
            Sideways text was auto-rotated by layout cues; please visually confirm upright direction.
          </div>
        )}

        {activeStep >= 0 && <StageProgress steps={SCAN_STEPS} activeIndex={activeStep} failed={Boolean(error)} />}

        <div className="st-btn-row" style={{ marginTop: 12 }}>
          {file && !result && (
            <button type="button" className="st-btn st-btn-primary st-btn-full-mobile" disabled={busy} onClick={() => void runScan()}>
              <Sparkles size={16} /> {busy ? 'Scanning…' : 'Enhance Document'}
            </button>
          )}
          {batchFiles.length > 1 && !batchPdfBlob && (
            <button type="button" className="st-btn st-btn-full-mobile" disabled={busy} onClick={() => void runBatchPdf()}>
              Scan all {batchFiles.length} → PDF
            </button>
          )}
          {busy && (
            <button type="button" className="st-btn" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          )}
          {pdfUrl && !keptOriginal && (
            <a href={pdfUrl} download={`${(file?.name || 'scan').replace(/\.[^.]+$/, '')}-${filter}.pdf`} className="st-btn st-btn-primary st-btn-full-mobile">
              <Download size={16} /> Download PDF
            </a>
          )}
          {batchPdfUrl && (
            <a href={batchPdfUrl} download="scanned-batch.pdf" className="st-btn st-btn-primary st-btn-full-mobile">
              <Download size={16} /> Download Batch PDF
            </a>
          )}
          {result && !keptOriginal && (
            <button type="button" className="st-btn" onClick={() => setKeptOriginal(true)}>
              Keep original
            </button>
          )}
          {file && (
            <button type="button" className="st-btn" onClick={resetAll}>
              <RotateCcw size={15} /> Reset
            </button>
          )}
        </div>

        {result?.diagnostics && (
          <details style={{ marginTop: 14, fontSize: 12 }}>
            <summary style={{ cursor: 'pointer', color: 'var(--st-text-muted)' }}>Technical diagnostics</summary>
            <pre style={{ overflow: 'auto', background: 'var(--st-surface-2)', padding: 10, borderRadius: 8, fontSize: 11 }}>
              {JSON.stringify({ ...result.diagnostics, timingsMs: result.timingsMs }, null, 2)}
            </pre>
          </details>
        )}
      </div>
    </div>
  );
}
