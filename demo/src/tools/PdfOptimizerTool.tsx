import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, FileUp, Minimize2, RotateCcw } from 'lucide-react';
import { analyzePdfForOptimization, optimizePdfBytes } from '../../../src/studio/pdf-optimizer.js';
import type { PdfAnalysisReport, PdfOptimizeProfile, PdfOptimizeResult } from '../../../src/studio/types.js';
import { PdfPreviewPane } from '../components/PdfPreviewPane.js';
import { StageProgress, type StageStep } from '../components/StageProgress.js';

const STEPS: StageStep[] = [
  { id: 'load', label: 'Loading PDF locally' },
  { id: 'inspect', label: 'Inspecting pages, images & signatures' },
  { id: 'opt', label: 'Optimizing embedded images & structure' },
  { id: 'validate', label: 'Validating output size & integrity' },
  { id: 'export', label: 'Ready to preview & download' },
];

function fmtBytes(b: number): string {
  return b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`;
}

export function PdfOptimizerTool() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);
  const [analysis, setAnalysis] = useState<PdfAnalysisReport | null>(null);
  const [profile, setProfile] = useState<PdfOptimizeProfile>('balanced');
  const [allowSigned, setAllowSigned] = useState(false);
  const [result, setResult] = useState<PdfOptimizeResult | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => { if (downloadUrl) URL.revokeObjectURL(downloadUrl); }, [downloadUrl]);

  const handleFile = async (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setResult(null);
    setError(null);
    setAllowSigned(false);
    setDownloadUrl(null);
    setActiveStep(0);
    setBusy(true);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      setRawBytes(bytes);
      setActiveStep(1);
      const rep = await analyzePdfForOptimization(bytes, f.name);
      setAnalysis(rep);
      setActiveStep(-1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not inspect this PDF.');
      setActiveStep(-1);
    } finally {
      setBusy(false);
    }
  };

  const runOptimize = async () => {
    if (!rawBytes) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setActiveStep(2);
    try {
      const res = await optimizePdfBytes(rawBytes, profile, { allowSignedDerivative: allowSigned });
      setActiveStep(3);
      setResult(res);
      setDownloadUrl(URL.createObjectURL(res.pdfBlob));
      setActiveStep(STEPS.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Optimization failed.');
      setActiveStep(-1);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setFile(null); setRawBytes(null); setAnalysis(null); setResult(null);
    setDownloadUrl(null); setError(null); setActiveStep(-1); setAllowSigned(false);
  };

  return (
    <div className="st-workspace">
      <div className="st-panel">
        {!file ? (
          <div className="st-dropzone" onClick={() => inputRef.current?.click()}>
            <div className="st-dropzone-icon"><Minimize2 size={24} /></div>
            <h2>Upload a PDF to optimize</h2>
            <p>Text and vector graphics stay crisp. Only oversized embedded JPEG images and PDF object structure are safely compacted.</p>
            <button type="button" className="st-btn st-btn-primary"><FileUp size={16} /> Choose PDF</button>
            <input ref={inputRef} type="file" accept="application/pdf,.pdf" className="st-hidden-input" onChange={(e) => void handleFile(e.target.files?.[0])} />
          </div>
        ) : (
          <PdfPreviewPane
            blob={result ? result.pdfBlob : file}
            title={result ? 'Optimized PDF preview' : 'Original PDF preview'}
          />
        )}
      </div>

      <div className="st-panel">
        <h3>Optimization Settings</h3>
        {error && <div className="st-alert st-alert-err">{error}</div>}

        {analysis && (
          <>
            <div className="st-stats-grid">
              <div className="st-stat"><span>Original</span><strong>{fmtBytes(analysis.fileSizeBytes)}</strong></div>
              <div className="st-stat"><span>Pages</span><strong>{analysis.pageCount}</strong></div>
              <div className="st-stat"><span>Images</span><strong>{analysis.imageCount}</strong></div>
              <div className="st-stat"><span>Signed</span><strong>{analysis.hasSignatures ? 'Yes' : 'No'}</strong></div>
            </div>

            {analysis.hasSignatures && (
              <div className="st-alert st-alert-warn">
                <AlertTriangle size={18} style={{ flexShrink: 0 }} />
                <div>
                  <strong>Digitally signed PDF detected.</strong> Optimizing creates a derivative copy and can invalidate original signatures.
                  <label style={{ display: 'flex', gap: 8, marginTop: 8, fontWeight: 600, cursor: 'pointer' }}>
                    <input type="checkbox" checked={allowSigned} onChange={(e) => setAllowSigned(e.target.checked)} />
                    Keep original &amp; create derivative copy
                  </label>
                </div>
              </div>
            )}

            {analysis.notes.map((n, i) => (
              <div key={i} className="st-alert st-alert-info">{n}</div>
            ))}

            <div className="st-field">
              <label>Profile</label>
              <div className="st-seg" role="group" aria-label="Optimization profile">
                <button type="button" aria-pressed={profile === 'small'} onClick={() => setProfile('small')}>Small file</button>
                <button type="button" aria-pressed={profile === 'balanced'} onClick={() => setProfile('balanced')}>Balanced</button>
                <button type="button" aria-pressed={profile === 'print'} onClick={() => setProfile('print')}>Print quality</button>
              </div>
            </div>
          </>
        )}

        {activeStep >= 0 && <StageProgress steps={STEPS} activeIndex={activeStep} failed={Boolean(error)} />}

        {result && (
          <div className="st-alert st-alert-ok">
            <div>
              <strong>{fmtBytes(result.originalBytes)} → {fmtBytes(result.outputBytes)}</strong> ({result.reductionPct}% smaller, {result.imagesRecompressed} image(s) optimized, {result.imagesSkipped} preserved).
              {result.warnings.map((w, i) => <div key={i} style={{ marginTop: 4, fontSize: 12 }}>{w}</div>)}
            </div>
          </div>
        )}

        <div className="st-btn-row">
          {analysis && (
            <button
              type="button"
              className="st-btn st-btn-primary st-btn-full-mobile"
              disabled={busy || (analysis.hasSignatures && !allowSigned)}
              onClick={() => void runOptimize()}
            >
              {busy ? 'Optimizing…' : 'Optimize PDF'}
            </button>
          )}
          {downloadUrl && result && (
            <a
              href={downloadUrl}
              download={`${(file?.name || 'document').replace(/\.pdf$/i, '')}-${result.isDerivativeCopy ? 'derivative-' : ''}${profile}.pdf`}
              className="st-btn st-btn-primary st-btn-full-mobile"
            >
              <Download size={16} /> Download PDF
            </a>
          )}
          {file && (
            <button type="button" className="st-btn" onClick={reset}><RotateCcw size={15} /> Reset</button>
          )}
        </div>
      </div>
    </div>
  );
}
