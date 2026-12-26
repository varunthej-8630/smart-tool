import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';

interface Props {
  blob: Blob | null;
  title?: string;
}

/**
 * Real offline PDF previewer powered by lazily imported `pdfjs-dist` with self-hosted worker.
 * Supports zoom, rotate, page navigation, and fullscreen inspection.
 */
export function PdfPreviewPane({ blob, title = 'PDF Preview' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setPageNum(1);
    setRotation(0);
    setZoom(1);
  }, [blob]);

  useEffect(() => {
    if (!blob) {
      setPageCount(0);
      return;
    }
    let cancelled = false;
    let destroyTask: (() => Promise<void>) | null = null;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = './smart-tools/pdf.worker.mjs';
        const data = new Uint8Array(await blob.arrayBuffer());
        const task = pdfjs.getDocument({ data });
        destroyTask = () => task.destroy();
        const doc = await task.promise;
        if (cancelled) return;
        setPageCount(doc.numPages);
        const safePage = Math.max(1, Math.min(doc.numPages, pageNum));
        const page = await doc.getPage(safePage);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: 1.25 * zoom, rotation });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to preview PDF.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (destroyTask) void destroyTask().catch(() => {});
    };
  }, [blob, pageNum, zoom, rotation]);

  if (!blob) return null;

  return (
    <div className={fullscreen ? 'st-pdf-fullscreen' : ''}>
      <div className="st-pdf-toolbar">
        <strong style={{ fontSize: 13 }}>{title}</strong>
        <div className="st-btn-row" style={{ gap: 6 }}>
          {pageCount > 1 && (
            <>
              <button type="button" className="st-icon-btn" aria-label="Previous page" disabled={pageNum <= 1} onClick={() => setPageNum((p) => Math.max(1, p - 1))}>
                <ChevronLeft size={16} />
              </button>
              <span style={{ fontSize: 12, color: 'var(--st-text-muted)' }}>
                {pageNum} / {pageCount}
              </span>
              <button type="button" className="st-icon-btn" aria-label="Next page" disabled={pageNum >= pageCount} onClick={() => setPageNum((p) => Math.min(pageCount, p + 1))}>
                <ChevronRight size={16} />
              </button>
            </>
          )}
          <button type="button" className="st-icon-btn" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}>
            <ZoomOut size={16} />
          </button>
          <button type="button" className="st-icon-btn" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}>
            <ZoomIn size={16} />
          </button>
          <button type="button" className="st-icon-btn" aria-label="Rotate preview" onClick={() => setRotation((r) => (r + 90) % 360)}>
            <RotateCw size={16} />
          </button>
          <button type="button" className="st-icon-btn" aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen preview'} onClick={() => setFullscreen((f) => !f)}>
            {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </div>
      {error ? (
        <div className="st-alert st-alert-warn">{error}</div>
      ) : (
        <div className="st-pdf-stage">
          {loading && <span style={{ fontSize: 12, color: 'var(--st-text-muted)' }}>Rendering page…</span>}
          <canvas ref={canvasRef} style={{ display: loading ? 'none' : 'block' }} />
        </div>
      )}
    </div>
  );
}
