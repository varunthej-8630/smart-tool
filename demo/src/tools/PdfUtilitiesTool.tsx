import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Download, FileUp, Files, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import {
  extractPdfRange,
  imagesToPdf,
  inspectPdfPages,
  mergePdfBytes,
  rebuildPdfFromPlan,
  splitPdfByRanges,
} from '../../../src/studio/pdf-utilities.js';
import { PdfPreviewPane } from '../components/PdfPreviewPane.js';
import { StageProgress, type StageStep } from '../components/StageProgress.js';

type UtilMode = 'pages' | 'merge' | 'split' | 'images';

interface PageItem {
  key: string;
  sourceIndex: number;
  pageNumber: number;
  rotationDeg: number;
  extraRotationDeg: number;
  fileName: string;
  widthPt: number;
  heightPt: number;
}

const STEPS: StageStep[] = [
  { id: 'load', label: 'Loading pages' },
  { id: 'apply', label: 'Applying page operation' },
  { id: 'done', label: 'Output PDF validated & ready' },
];

export function PdfUtilitiesTool() {
  const pdfRef = useRef<HTMLInputElement | null>(null);
  const imgRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<UtilMode>('pages');
  const [sources, setSources] = useState<Array<{ name: string; bytes: Uint8Array }>>([]);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [rangeText, setRangeText] = useState('');
  const [imgFiles, setImgFiles] = useState<File[]>([]);
  const [outBlob, setOutBlob] = useState<Blob | null>(null);
  const [outUrl, setOutUrl] = useState<string | null>(null);
  const [outName, setOutName] = useState('output.pdf');
  const [splitOuts, setSplitOuts] = useState<Array<{ label: string; url: string }>>([]);
  const [activeStep, setActiveStep] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => { if (outUrl) URL.revokeObjectURL(outUrl); }, [outUrl]);
  useEffect(() => () => { splitOuts.forEach((s) => URL.revokeObjectURL(s.url)); }, [splitOuts]);

  const loadPdfs = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setError(null);
    setActiveStep(0);
    try {
      const nextSources = [...sources];
      const nextPages = [...pages];
      for (const f of Array.from(list)) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const srcIdx = nextSources.length;
        const meta = await inspectPdfPages(bytes, srcIdx);
        nextSources.push({ name: f.name, bytes });
        for (const m of meta) {
          nextPages.push({
            key: `${srcIdx}-${m.pageNumber}-${Math.random().toString(36).slice(2)}`,
            sourceIndex: srcIdx,
            pageNumber: m.pageNumber,
            rotationDeg: m.rotationDeg,
            extraRotationDeg: 0,
            fileName: f.name,
            widthPt: m.widthPt,
            heightPt: m.heightPt,
          });
        }
      }
      setSources(nextSources);
      setPages(nextPages);
      setOutBlob(null);
      setOutUrl(null);
      setActiveStep(-1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read PDF file(s).');
      setActiveStep(-1);
    }
  };

  const runOperation = async () => {
    setBusy(true);
    setError(null);
    setSplitOuts([]);
    setActiveStep(1);
    try {
      if (mode === 'images') {
        const items = [];
        for (const f of imgFiles) {
          const bmp = await createImageBitmap(f);
          let bytes: Uint8Array;
          let mimeType = f.type || 'image/jpeg';
          if (mimeType === 'image/png' || mimeType === 'image/jpeg') {
            bytes = new Uint8Array(await f.arrayBuffer());
          } else {
            const c = document.createElement('canvas');
            c.width = bmp.width; c.height = bmp.height;
            const ctx = c.getContext('2d')!;
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0);
            const bl = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.88));
            bytes = new Uint8Array(await bl.arrayBuffer());
            mimeType = 'image/jpeg';
          }
          items.push({ bytes, mimeType, width: bmp.width, height: bmp.height });
          bmp.close();
        }
        const res = await imagesToPdf(items, { paperSize: 'A4', orientation: 'auto', marginPt: 18 });
        setOutBlob(res.pdfBlob);
        setOutUrl(URL.createObjectURL(res.pdfBlob));
        setOutName('images-combined.pdf');
      } else if (mode === 'merge') {
        const res = await mergePdfBytes(sources.map((s) => s.bytes));
        setOutBlob(res.pdfBlob);
        setOutUrl(URL.createObjectURL(res.pdfBlob));
        setOutName('merged.pdf');
      } else if (mode === 'split') {
        if (!sources[0]) throw new Error('Upload a PDF to split.');
        const extracted = await extractPdfRange(sources[0].bytes, rangeText);
        const parts = await splitPdfByRanges(sources[0].bytes, rangeText);
        setOutBlob(extracted.pdfBlob);
        setOutUrl(URL.createObjectURL(extracted.pdfBlob));
        setOutName('extracted-pages.pdf');
        setSplitOuts(parts.map((p) => ({ label: p.label, url: URL.createObjectURL(p.result.pdfBlob) })));
      } else {
        const res = await rebuildPdfFromPlan(
          sources.map((s) => s.bytes),
          pages.map((p) => ({ sourceIndex: p.sourceIndex, pageNumber: p.pageNumber, extraRotationDeg: p.extraRotationDeg })),
        );
        setOutBlob(res.pdfBlob);
        setOutUrl(URL.createObjectURL(res.pdfBlob));
        setOutName('organized.pdf');
      }
      setActiveStep(STEPS.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF operation failed.');
      setActiveStep(-1);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setSources([]); setPages([]); setImgFiles([]); setRangeText('');
    setOutBlob(null); setOutUrl(null); setSplitOuts([]); setError(null); setActiveStep(-1);
  };

  const movePage = (from: number, to: number) => {
    if (to < 0 || to >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item!);
      return next;
    });
  };

  return (
    <div className="st-workspace">
      <div className="st-panel">
        <div className="st-seg" style={{ marginBottom: 14 }}>
          <button type="button" aria-pressed={mode === 'pages'} onClick={() => setMode('pages')}>Reorder / Rotate / Delete</button>
          <button type="button" aria-pressed={mode === 'merge'} onClick={() => setMode('merge')}>Merge PDFs</button>
          <button type="button" aria-pressed={mode === 'split'} onClick={() => setMode('split')}>Split / Extract</button>
          <button type="button" aria-pressed={mode === 'images'} onClick={() => setMode('images')}>Images → PDF</button>
        </div>

        {mode !== 'images' ? (
          <div className="st-dropzone" style={{ padding: 20, marginBottom: 14 }} onClick={() => pdfRef.current?.click()}>
            <div className="st-btn-row st-btn-row-center">
              <Files size={20} color="var(--st-accent)" />
              <strong>{sources.length ? 'Add more PDFs' : 'Upload PDF file(s)'}</strong>
              <span className="st-btn st-btn-sm st-btn-primary"><FileUp size={14} /> Browse</span>
            </div>
            <input ref={pdfRef} type="file" accept="application/pdf,.pdf" multiple className="st-hidden-input" onChange={(e) => void loadPdfs(e.target.files)} />
          </div>
        ) : (
          <div className="st-dropzone" style={{ padding: 20, marginBottom: 14 }} onClick={() => imgRef.current?.click()}>
            <div className="st-btn-row st-btn-row-center">
              <Files size={20} color="var(--st-accent)" />
              <strong>{imgFiles.length ? `${imgFiles.length} image(s) ready` : 'Select JPEG, PNG or WebP images'}</strong>
              <span className="st-btn st-btn-sm st-btn-primary"><FileUp size={14} /> Browse</span>
            </div>
            <input ref={imgRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="st-hidden-input" onChange={(e) => setImgFiles(Array.from(e.target.files ?? []))} />
          </div>
        )}

        {mode === 'pages' && pages.length > 0 && (
          <div className="st-thumb-grid">
            {pages.map((p, idx) => (
              <div key={p.key} className="st-thumb-card">
                <div style={{ padding: '18px 8px', textAlign: 'center', background: '#fff', borderRadius: 6, color: '#1e293b', fontWeight: 700, fontSize: 18, transform: `rotate(${p.extraRotationDeg}deg)`, transition: 'transform 260ms ease' }}>
                  P{p.pageNumber}
                </div>
                <div className="st-thumb-meta">{p.fileName.slice(0, 14)} · {Math.round(p.widthPt)}×{Math.round(p.heightPt)} pt</div>
                <div className="st-thumb-actions">
                  <button type="button" className="st-btn st-btn-sm" aria-label="Move left" disabled={idx === 0} onClick={() => movePage(idx, idx - 1)}><ArrowLeft size={13} /></button>
                  <button type="button" className="st-btn st-btn-sm" aria-label="Rotate" onClick={() => setPages((prev) => prev.map((x, i) => i === idx ? { ...x, extraRotationDeg: (x.extraRotationDeg + 90) % 360 } : x))}><RotateCw size={13} /></button>
                  <button type="button" className="st-btn st-btn-sm" aria-label="Move right" disabled={idx === pages.length - 1} onClick={() => movePage(idx, idx + 1)}><ArrowRight size={13} /></button>
                  <button type="button" className="st-btn st-btn-sm st-btn-danger" aria-label="Delete page" onClick={() => setPages((prev) => prev.filter((_, i) => i !== idx))}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        )}

        {mode === 'merge' && sources.length > 0 && (
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {sources.map((s, i) => <li key={i}>{s.name} ({pages.filter((p) => p.sourceIndex === i).length} pages)</li>)}
          </ul>
        )}

        {outBlob && <div style={{ marginTop: 14 }}><PdfPreviewPane blob={outBlob} title="Output PDF preview" /></div>}
      </div>

      <div className="st-panel">
        <h3>Operation Controls</h3>
        {error && <div className="st-alert st-alert-err">{error}</div>}
        {mode === 'split' && (
          <div className="st-field">
            <label>Page ranges (e.g. "1-2, 4")</label>
            <input className="st-input" value={rangeText} placeholder="1-2, 3" onChange={(e) => setRangeText(e.target.value)} />
          </div>
        )}
        <div className="st-stats-grid">
          <div className="st-stat"><span>Files</span><strong>{mode === 'images' ? imgFiles.length : sources.length}</strong></div>
          <div className="st-stat"><span>Pages</span><strong>{mode === 'images' ? imgFiles.length : pages.length}</strong></div>
        </div>
        {activeStep >= 0 && <StageProgress steps={STEPS} activeIndex={activeStep} failed={Boolean(error)} />}
        <div className="st-btn-row">
          <button
            type="button"
            className="st-btn st-btn-primary st-btn-full-mobile"
            disabled={busy || (mode === 'images' ? imgFiles.length === 0 : pages.length === 0)}
            onClick={() => void runOperation()}
          >
            {busy ? 'Processing…' : mode === 'merge' ? 'Merge PDFs' : mode === 'split' ? 'Split / Extract' : mode === 'images' ? 'Convert to PDF' : 'Save Organized PDF'}
          </button>
          {outUrl && (
            <a href={outUrl} download={outName} className="st-btn st-btn-primary st-btn-full-mobile">
              <Download size={16} /> Download PDF
            </a>
          )}
          {(sources.length > 0 || imgFiles.length > 0) && (
            <button type="button" className="st-btn" onClick={reset}><RotateCcw size={15} /> Reset</button>
          )}
        </div>
        {splitOuts.length > 1 && (
          <div style={{ marginTop: 14 }}>
            <strong style={{ fontSize: 12.5 }}>Individual Split Files:</strong>
            <div className="st-btn-row" style={{ marginTop: 6 }}>
              {splitOuts.map((s) => (
                <a key={s.label} href={s.url} download={`${s.label}.pdf`} className="st-btn st-btn-sm">
                  <Download size={13} /> {s.label}.pdf
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
