import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  CreditCard,
  FileCheck2,
  Files,
  LayoutGrid,
  Minimize2,
  Moon,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { SmartScannerTool } from './tools/SmartScannerTool.js';
import { PdfOptimizerTool } from './tools/PdfOptimizerTool.js';
import { SignatureValidatorTool } from './tools/SignatureValidatorTool.js';
import { IdCopyTool } from './tools/IdCopyTool.js';
import { PhotoCollageTool } from './tools/PhotoCollageTool.js';
import { PdfUtilitiesTool } from './tools/PdfUtilitiesTool.js';

type ToolId = 'scanner' | 'optimizer' | 'signatures' | 'id-copy' | 'collage' | 'utilities';

interface ToolDef {
  id: ToolId;
  title: string;
  shortDesc: string;
  fullDesc: string;
  badge: string;
  icon: React.ComponentType<{ size?: number }>;
  cta: string;
}

const TOOLS: ToolDef[] = [
  {
    id: 'scanner',
    title: 'Smart Scanner',
    shortDesc: 'Auto-detect edges, remove background, straighten perspective, and export print-ready Normal or Enhanced PDFs.',
    fullDesc: 'Turn photos of papers, notebooks, receipts, certificates, or laminated ID cards into crisp cropped scans locally using WebAssembly OpenCV.',
    badge: 'Local OpenCV',
    icon: ScanLine,
    cta: 'Open scanner',
  },
  {
    id: 'optimizer',
    title: 'PDF Optimizer',
    shortDesc: 'Inspect pages and embedded images, shrink oversized PDFs with Small, Balanced, or Print profiles while preserving vectors.',
    fullDesc: 'Recompress JPEG XObjects in place and save with compact streams. Digitally signed PDFs are flagged and protected by default.',
    badge: 'Vector-safe',
    icon: Minimize2,
    cta: 'Optimize PDF',
  },
  {
    id: 'signatures',
    title: 'Signature Validator',
    shortDesc: 'Read-only inspection of PDF ByteRange digests and CMS signatures with honest cryptographic status reporting.',
    fullDesc: 'Verify whether signed PDF bytes remain unmodified offline using Web Crypto. Clearly states trust-store and revocation limitations.',
    badge: 'Read-only',
    icon: FileCheck2,
    cta: 'Inspect PDF',
  },
  {
    id: 'id-copy',
    title: 'ID Copy Maker',
    shortDesc: 'Combine front and back ID card photos onto one sheet with automatic boundary cropping and optional cut guides.',
    fullDesc: 'Choose side-by-side, vertical, front-only, or back-only layouts with 1–4 copies per print sheet and safe ID-card enhancement.',
    badge: 'Front & back',
    icon: CreditCard,
    cta: 'Create ID copy',
  },
  {
    id: 'collage',
    title: 'Photo Collage Sheet',
    shortDesc: 'Arrange multiple photos onto crisp multi-page print sheets with 2, 4, 6, 8, 9, or 12-up layouts.',
    fullDesc: 'Reorder images, pick fit or cover-crop framing, adjust margins, borders, and cut guides, and export directly to PDF.',
    badge: 'Multi-page',
    icon: LayoutGrid,
    cta: 'Build sheet',
  },
  {
    id: 'utilities',
    title: 'PDF Utilities',
    shortDesc: 'Merge PDFs, split or extract page ranges, reorder, rotate, delete pages, and convert images to PDF offline.',
    fullDesc: 'Everyday document preparation tools running entirely in your browser with live PDF preview before downloading.',
    badge: '6-in-1',
    icon: Files,
    cta: 'Open utilities',
  },
];

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined') {
    const saved = window.localStorage.getItem('docprep-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  }
  return 'light';
}

function getInitialTool(): ToolId | null {
  if (typeof window !== 'undefined') {
    const hash = window.location.hash.replace(/^#\/?/, '') as ToolId;
    if (TOOLS.some((t) => t.id === hash)) return hash;
  }
  return null;
}

export function App(): React.ReactElement {
  const [activeTool, setActiveTool] = useState<ToolId | null>(getInitialTool);
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('docprep-theme', theme);
    } catch {
      // ignore storage errors in restricted contexts
    }
  }, [theme]);

  useEffect(() => {
    const onHash = () => setActiveTool(getInitialTool());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = (id: ToolId | null) => {
    setActiveTool(id);
    if (typeof window !== 'undefined') {
      window.location.hash = id ? `#/${id}` : '#/';
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const current = TOOLS.find((t) => t.id === activeTool) ?? null;

  const renderTool = (id: ToolId) => {
    switch (id) {
      case 'scanner':
        return <SmartScannerTool />;
      case 'optimizer':
        return <PdfOptimizerTool />;
      case 'signatures':
        return <SignatureValidatorTool />;
      case 'id-copy':
        return <IdCopyTool />;
      case 'collage':
        return <PhotoCollageTool />;
      case 'utilities':
        return <PdfUtilitiesTool />;
    }
  };

  return (
    <div className="st-shell">
      <header className="st-header">
        <div className="st-header-inner">
          <button
            type="button"
            className="st-brand"
            onClick={() => navigate(null)}
            aria-label="DocPrep Studio home"
          >
            <span className="st-brand-mark" aria-hidden="true">
              <Sparkles size={18} />
            </span>
            <span>
              <span className="st-brand-title">DocPrep Studio</span>
              <span className="st-brand-sub">Smart Document &amp; Print Preparation</span>
            </span>
          </button>

          <div className="st-header-actions">
            {current && (
              <button
                type="button"
                className="st-btn st-btn-sm"
                onClick={() => navigate(null)}
              >
                All tools
              </button>
            )}
            <button
              type="button"
              className="st-icon-btn"
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          </div>
        </div>
      </header>

      <main className="st-main">
        {!current ? (
          <>
            <section className="st-hero">
              <span className="st-pill">
                <ShieldCheck size={14} /> 100% local browser processing
              </span>
              <h1>Prepare any document for clean printing</h1>
              <p>
                Scan, straighten, compress, inspect signatures, lay out ID copies, build photo
                sheets, and organize PDFs — directly on your device with zero uploads.
              </p>
            </section>

            <section className="st-tool-grid" aria-label="Document preparation tools">
              {TOOLS.map((tool) => {
                const Icon = tool.icon;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    className="st-card"
                    data-tool-card={tool.id}
                    onClick={() => navigate(tool.id)}
                  >
                    <span className="st-card-icon" aria-hidden="true">
                      <Icon size={22} />
                    </span>
                    <h2>{tool.title}</h2>
                    <p>{tool.shortDesc}</p>
                    <div className="st-card-foot">
                      <span>{tool.badge}</span>
                      <span aria-hidden="true">
                        {tool.cta} <ArrowRight size={14} className="st-inline-icon" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </section>

            <div className="st-privacy-strip" role="note">
              <ShieldCheck size={18} />
              <span>
                Files stay on your device. No servers, no cloud uploads, no accounts, and no
                original files are ever overwritten automatically.
              </span>
            </div>
          </>
        ) : (
          <>
            <nav className="st-breadcrumb" aria-label="Breadcrumb">
              <button type="button" className="st-link-btn" onClick={() => navigate(null)}>
                Tools
              </button>
              <ChevronRight size={14} aria-hidden="true" />
              <span aria-current="page">{current.title}</span>
            </nav>

            <div className="st-tool-head">
              <div>
                <h1>{current.title}</h1>
                <p>{current.fullDesc}</p>
              </div>
              <span className="st-pill">{current.badge}</span>
            </div>

            {renderTool(current.id)}
          </>
        )}
      </main>

      <footer className="st-footer">
        DocPrep Studio — Local-only document &amp; print preparation toolkit. No files leave your
        browser.
      </footer>
    </div>
  );
}
