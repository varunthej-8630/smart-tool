import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, HelpCircle, RotateCcw, ShieldCheck, ShieldX } from 'lucide-react';
import { validatePdfSignatures } from '../../../src/studio/pdf-signatures.js';
import type { SignatureStatus, SignatureValidationReport } from '../../../src/studio/types.js';
import { PdfPreviewPane } from '../components/PdfPreviewPane.js';
import { StageProgress, type StageStep } from '../components/StageProgress.js';

const STEPS: StageStep[] = [
  { id: 'load', label: 'Reading PDF read-only' },
  { id: 'detect', label: 'Detecting signature fields & ByteRange' },
  { id: 'cert', label: 'Inspecting embedded certificates' },
  { id: 'verify', label: 'Checking cryptographic integrity (Web Crypto)' },
  { id: 'trust', label: 'Reporting trust & offline limitations' },
];

function badgeClass(status: SignatureStatus): string {
  if (status === 'valid_trusted') return 'st-alert-ok';
  if (status === 'valid_untrusted' || status === 'unable_to_verify') return 'st-alert-warn';
  return 'st-alert-err';
}

function StatusIcon({ status }: { status: SignatureStatus }) {
  if (status === 'valid_trusted') return <CheckCircle2 size={18} />;
  if (status === 'valid_untrusted') return <AlertTriangle size={18} />;
  if (status === 'unable_to_verify') return <HelpCircle size={18} />;
  return <ShieldX size={18} />;
}

export function SignatureValidatorTool() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<SignatureValidationReport | null>(null);
  const [activeStep, setActiveStep] = useState(-1);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setReport(null);
    setError(null);
    setActiveStep(0);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      setActiveStep(2);
      const rep = await validatePdfSignatures(bytes, f.name);
      setActiveStep(STEPS.length);
      setReport(rep);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect PDF signatures.');
      setActiveStep(-1);
    }
  };

  return (
    <div className="st-workspace">
      <div className="st-panel">
        {!file ? (
          <div className="st-dropzone" onClick={() => inputRef.current?.click()}>
            <div className="st-dropzone-icon"><ShieldCheck size={24} /></div>
            <h2>Select a PDF to inspect signatures</h2>
            <p>Read-only local inspection using Web Crypto. Signed PDFs are never uploaded externally or modified.</p>
            <button type="button" className="st-btn st-btn-primary"><FileUp size={16} /> Choose PDF</button>
            <input ref={inputRef} type="file" accept="application/pdf,.pdf" className="st-hidden-input" onChange={(e) => void handleFile(e.target.files?.[0])} />
          </div>
        ) : (
          <PdfPreviewPane blob={file} title="Original signed PDF (read-only)" />
        )}
      </div>

      <div className="st-panel">
        <h3>Verification Report</h3>
        {error && <div className="st-alert st-alert-err">{error}</div>}
        {activeStep >= 0 && <StageProgress steps={STEPS} activeIndex={activeStep} failed={Boolean(error)} />}

        {report && report.signatureCount === 0 && (
          <div className="st-alert st-alert-info">
            <div>
              <strong>No cryptographic signatures found.</strong>
              {report.visibleSignatureHint && <div style={{ marginTop: 4 }}>Signature field markers were seen without a complete ByteRange signature.</div>}
              <div style={{ marginTop: 4 }}>A visible ink/image signature is NOT a cryptographic digital signature.</div>
            </div>
          </div>
        )}

        {report && report.signatures.map((sig, idx) => (
          <div key={idx} className={`st-alert ${badgeClass(sig.status)}`} style={{ flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <StatusIcon status={sig.status} />
              <strong>{sig.fieldName}: {sig.statusLabel}</strong>
            </div>
            <div style={{ fontSize: 12, color: 'var(--st-text)' }}>
              <div><strong>Signer:</strong> {sig.signerName ?? 'Unavailable'}</div>
              <div><strong>Issuer:</strong> {sig.issuerName ?? 'Unavailable'}</div>
              <div><strong>Algorithm:</strong> {sig.signatureAlgorithm ?? 'Unknown'} / {sig.digestAlgorithm ?? 'Unknown'}</div>
              <div><strong>Signing time:</strong> {sig.signingTime ?? 'Not embedded'}</div>
              <div><strong>Validity:</strong> {sig.certNotBefore ?? '?'} → {sig.certNotAfter ?? '?'} {sig.isExpired ? '(EXPIRED)' : ''}</div>
              <div><strong>Covers whole file:</strong> {sig.coversWholeDocument ? 'Yes' : 'No (trailing bytes detected)'}</div>
              {sig.reason && <div><strong>Reason:</strong> {sig.reason}</div>}
              {sig.details.map((d, i) => <div key={i} style={{ marginTop: 4, color: 'var(--st-text-muted)' }}>• {d}</div>)}
            </div>
          </div>
        ))}

        {report && (
          <div className="st-alert st-alert-info" style={{ flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <strong>Offline Verification Limitations</strong>
            {report.limitations.map((l, i) => <div key={i}>• {l}</div>)}
          </div>
        )}

        {file && (
          <div className="st-btn-row">
            <button type="button" className="st-btn" onClick={() => { setFile(null); setReport(null); setActiveStep(-1); setError(null); }}>
              <RotateCcw size={15} /> Check another PDF
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
