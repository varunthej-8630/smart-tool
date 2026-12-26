import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createSmartToolsEngine,
  detectRuntimeCapabilities,
  type ImproveResult,
  type SmartToolsEngine,
} from '../../src/index.js';
import { DocumentImprover } from '../../src/react/index.js';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type AcceptedChoice = {
  choice: 'improved' | 'original';
  result?: ImproveResult;
  file: File;
};

export function App(): React.ReactElement {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [accepted, setAccepted] = useState<AcceptedChoice | null>(null);
  const [lastResult, setLastResult] = useState<ImproveResult | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  });
  const [acceptedPdfUrl, setAcceptedPdfUrl] = useState<string | null>(null);

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // React 18/19 StrictMode-safe lazy engine lifecycle:
  // Creates the lightweight handle inside useEffect so StrictMode's simulated unmount/remount
  // never leaves a permanently disposed `useMemo` singleton. Zero OpenCV load until button click.
  const [engine, setEngine] = useState<SmartToolsEngine | null>(null);

  const capabilities = useMemo(() => detectRuntimeCapabilities(), []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const instance = createSmartToolsEngine({
      assets: {
        opencvJsUrl: './smart-tools/opencv.js',
        workerUrl: './smart-tools/geometry.worker.js',
      },
      idleTerminateMs: 60_000,
    });
    setEngine(instance);
    return () => {
      instance.dispose();
    };
  }, []);

  useEffect(() => {
    if (accepted?.result?.pdfBlob) {
      const u = URL.createObjectURL(accepted.result.pdfBlob);
      setAcceptedPdfUrl(u);
      return () => URL.revokeObjectURL(u);
    }
    setAcceptedPdfUrl(null);
    return undefined;
  }, [accepted]);

  function handleSelectFile(file: File | null | undefined) {
    if (!file) return;
    setSelectedFile(file);
    setAccepted(null);
    setLastResult(null);
  }

  function handleClear() {
    setSelectedFile(null);
    setAccepted(null);
    setLastResult(null);
    if (galleryInputRef.current) galleryInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  }

  function handleDrop(ev: React.DragEvent<HTMLDivElement>) {
    ev.preventDefault();
    setDragActive(false);
    const f = ev.dataTransfer.files?.[0];
    if (f) handleSelectFile(f);
  }

  const devDiagnostics = useMemo(() => {
    if (!lastResult) return null;
    return {
      status: lastResult.status,
      previewMimeType: lastResult.previewMimeType,
      previewDimensions: `${lastResult.previewWidth}x${lastResult.previewHeight}`,
      originalBytes: lastResult.originalFile.size,
      previewBytes: lastResult.previewBlob.size,
      pdfBytes: lastResult.pdfBlob?.size ?? null,
      pdfMeta: lastResult.pdfMeta,
      cropApplied: lastResult.confidence.cropApplied,
      enhancementApplied: lastResult.confidence.enhancementApplied,
      selectedFilter: lastResult.selectedFilter,
      enhancementProfile: lastResult.enhancementProfile,
      normalAvailable: Boolean(lastResult.variants?.normal?.available),
      normalBytes: lastResult.variants?.normal?.blob.size ?? null,
      enhancedAvailable: Boolean(lastResult.variants?.enhanced?.available),
      enhancedBytes: lastResult.variants?.enhanced?.blob.size ?? null,
      detectedQuad: lastResult.detectedQuad,
      diagnostics: lastResult.diagnostics ?? null,
      warnings: lastResult.warnings.map((w) => w.code),
      timingsMs: lastResult.timingsMs,
      deviceClass: capabilities.deviceClass,
    };
  }, [lastResult, capabilities.deviceClass]);

  return (
    <div className="demo-shell">
      <header className="demo-header">
        <div className="demo-brand">
          <span className="demo-dot" aria-hidden="true" />
          <span>PrintHub</span>
          <span className="demo-brand-sub">Smart Document Enhance</span>
        </div>
        <button
          type="button"
          className="demo-theme-btn"
          aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
          onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        >
          {theme === 'light' ? 'Dark' : 'Light'}
        </button>
      </header>

      <main className="demo-main">
        <div className="demo-hero">
          <h1 className="demo-title">Improve your document photo</h1>
          <p className="demo-subtitle">
            Preview your JPG or PNG first, then click Improve Document when you want automatic straightening, cleaner readability, and a print-ready PDF.
          </p>
        </div>

        {/* Hidden file inputs for gallery and mobile camera */}
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/jpeg,image/png,.jpg,.jpeg,.png"
          className="demo-file-input"
          aria-label="Choose image from device"
          onChange={(ev) => handleSelectFile(ev.target.files?.[0])}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/jpeg,image/png"
          capture="environment"
          className="demo-file-input"
          aria-label="Take document photo with camera"
          onChange={(ev) => handleSelectFile(ev.target.files?.[0])}
        />

        {!selectedFile && (
          <div
            className={`demo-dropzone ${dragActive ? 'demo-dropzone-active' : ''}`}
            onDragOver={(ev) => {
              ev.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
          >
            <p className="demo-drop-title">Drop a document photo here</p>
            <p className="demo-drop-hint">Supports JPEG and PNG. Nothing runs automatically on upload.</p>
            <div className="demo-picker-row">
              <button
                type="button"
                className="ph-si-btn ph-si-btn-primary"
                onClick={() => galleryInputRef.current?.click()}
              >
                Select image
              </button>
              <button
                type="button"
                className="ph-si-btn ph-si-btn-secondary"
                onClick={() => cameraInputRef.current?.click()}
              >
                Take photo
              </button>
            </div>
          </div>
        )}

        {selectedFile && (
          <>
            <div className="demo-topbar">
              <span className="demo-file-meta">
                {selectedFile.name} · {formatBytes(selectedFile.size)}
              </span>
              <button
                type="button"
                className="ph-si-btn ph-si-btn-secondary"
                onClick={handleClear}
              >
                Select another document
              </button>
            </div>

            {!accepted && engine ? (
              <DocumentImprover
                file={selectedFile}
                engine={engine}
                onResult={(res) => setLastResult(res)}
                onAccept={(res) => {
                  setLastResult(res);
                  setAccepted({ choice: 'improved', result: res, file: selectedFile });
                }}
                onKeepOriginal={(_file, res) => {
                  if (res) setLastResult(res);
                  setAccepted({ choice: 'original', result: res, file: selectedFile });
                }}
              />
            ) : !accepted ? null : (
              <div className="demo-accepted-card" role="status" aria-live="polite">
                <strong>
                  {accepted.choice === 'improved'
                    ? 'Improved document selected'
                    : 'Original document kept'}
                </strong>
                <p>
                  {accepted.choice === 'improved'
                    ? 'Your host app would now attach this approved document to the PrintHub order. Your original file was never overwritten.'
                    : 'Your untouched original file remains selected for printing.'}
                </p>
                <div className="ph-si-actions">
                  {acceptedPdfUrl && (
                    <a
                      href={acceptedPdfUrl}
                      download={`${selectedFile.name.replace(/\.[^.]+$/, '') || 'document'}.pdf`}
                      className="ph-si-btn ph-si-btn-primary"
                    >
                      Download PDF
                    </a>
                  )}
                  <button
                    type="button"
                    className="ph-si-btn ph-si-btn-secondary"
                    onClick={handleClear}
                  >
                    Select another document
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        <p className="demo-privacy">
          Processed privately on your device. Documents are never uploaded to external servers or modified automatically.
        </p>

        {/* Separate development diagnostics — not part of DocumentImprover */}
        <details className="demo-dev-details">
          <summary>Developer diagnostics (demo only)</summary>
          <pre className="demo-dev-pre">
            {JSON.stringify(
              {
                supported: capabilities.supported,
                deviceClass: capabilities.deviceClass,
                provisionalMaxInputPixels: capabilities.provisionalMaxInputPixels,
                lastResult: devDiagnostics,
              },
              null,
              2,
            )}
          </pre>
        </details>
      </main>
    </div>
  );
}
