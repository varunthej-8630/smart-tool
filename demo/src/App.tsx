import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  CreditCard,
  FileDown,
  Files,
  HardDrive,
  LayoutGrid,
  Minimize2,
  Moon,
  Printer,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { SmartScannerTool } from './tools/SmartScannerTool.js';
import { PdfOptimizerTool } from './tools/PdfOptimizerTool.js';
import { IdCopyTool } from './tools/IdCopyTool.js';
import { PhotoCollageTool } from './tools/PhotoCollageTool.js';
import { PdfUtilitiesTool } from './tools/PdfUtilitiesTool.js';

type ToolId = 'scanner' | 'optimizer' | 'id-copy' | 'collage' | 'utilities';

interface ToolDef {
  id: ToolId;
  title: string;
  navLabel: string;
  shortDesc: string;
  fullDesc: string;
  badge: string;
  icon: React.ComponentType<{ size?: number }>;
  cta: string;
  tone?: 'teal' | 'coral';
  shortcut: string;
}

const TOOLS: ToolDef[] = [
  {
    id: 'scanner',
    title: 'Smart Scanner',
    navLabel: 'Scanner',
    shortDesc: 'Auto-detect edges, remove background, straighten perspective, and export Normal or Enhanced PDFs.',
    fullDesc: 'Turn photos of papers, notebooks, receipts, certificates, or laminated ID cards into crisp cropped scans locally using WebAssembly OpenCV.',
    badge: 'Local OpenCV',
    icon: ScanLine,
    cta: 'Open scanner',
    tone: 'teal',
    shortcut: '1',
  },
  {
    id: 'optimizer',
    title: 'PDF Optimizer',
    navLabel: 'Optimize',
    shortDesc: 'Shrink oversized PDFs with Small, Balanced, or Print quality profiles while keeping text and vectors sharp.',
    fullDesc: 'Inspect pages and embedded images, recompress JPEG XObjects in place, and save compact streams without full-page rasterization.',
    badge: 'Vector-safe',
    icon: Minimize2,
    cta: 'Optimize PDF',
    tone: 'coral',
    shortcut: '2',
  },
  {
    id: 'id-copy',
    title: 'ID Copy Maker',
    navLabel: 'ID Copy',
    shortDesc: 'Place front and back ID card photos onto one clean print sheet with auto-cropping and cut guides.',
    fullDesc: 'Choose side-by-side, vertical, front-only, or back-only layouts with 1–4 copies per sheet and ID-safe colour preservation.',
    badge: 'Front & back',
    icon: CreditCard,
    cta: 'Create sheet',
    tone: 'teal',
    shortcut: '3',
  },
  {
    id: 'collage',
    title: 'Photo Collage Sheet',
    navLabel: 'Collage',
    shortDesc: 'Arrange photos into crisp 2, 4, 6, 8, 9, or 12-up multi-page print sheets with fit or crop framing.',
    fullDesc: 'Reorder images, fine-tune margins, spacing, borders, and cut guides, and export directly to print-ready PDF.',
    badge: 'Multi-page',
    icon: LayoutGrid,
    cta: 'Build sheet',
    tone: 'coral',
    shortcut: '4',
  },
  {
    id: 'utilities',
    title: 'PDF Utilities',
    navLabel: 'PDF Tools',
    shortDesc: 'Merge PDFs, split or extract page ranges, reorder, rotate, delete pages, and convert images to PDF.',
    fullDesc: 'Everyday offline PDF organization tools with live canvas previews before downloading.',
    badge: '6-in-1',
    icon: Files,
    cta: 'Open tools',
    tone: 'teal',
    shortcut: '5',
  },
];

const COMPANION_TOOLS = TOOLS.filter((t) => t.id !== 'scanner');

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
      // ignore storage errors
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

  // Keyboard shortcuts: 1-5 jump directly to a tool, Escape returns to hub
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === 'Escape' && activeTool) {
        navigate(null);
        return;
      }
      const match = TOOLS.find((t) => t.shortcut === ev.key);
      if (match) navigate(match.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool]);

  const current = TOOLS.find((t) => t.id === activeTool) ?? null;

  const renderTool = (id: ToolId) => {
    switch (id) {
      case 'scanner':
        return <SmartScannerTool />;
      case 'optimizer':
        return <PdfOptimizerTool />;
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
              <Sparkles size={17} />
            </span>
            <span>
              <span className="st-brand-title">DocPrep Studio</span>
              <span className="st-brand-sub">Document &amp; Print Workspace</span>
            </span>
          </button>

          <nav className="st-nav-pills" aria-label="Quick tool switcher">
            {TOOLS.map((tool) => {
              const Icon = tool.icon;
              const active = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  className="st-nav-pill"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigate(tool.id)}
                >
                  <Icon size={14} />
                  <span>{tool.navLabel}</span>
                </button>
              );
            })}
          </nav>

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

        <nav className="st-mobile-rail" aria-label="Tools navigation">
          {TOOLS.map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                className="st-nav-pill"
                aria-current={active ? 'page' : undefined}
                onClick={() => navigate(tool.id)}
              >
                <Icon size={13} />
                <span>{tool.navLabel}</span>
              </button>
            );
          })}
        </nav>
      </header>

      <main className="st-main" key={activeTool ?? 'home'}>
        {!current ? (
          <>
            <section className="st-home-hero">
              <div className="st-home-hero-copy">
                <span className="st-eyebrow">
                  <ShieldCheck size={14} /> 100% local · Zero uploads
                </span>
                <h1>Clean scans &amp; print-ready PDFs in seconds.</h1>
                <p>
                  Everything you need to prepare papers, ID cards, photo sheets, and PDFs for crisp
                  printing — directly inside your browser.
                </p>
              </div>
              <div className="st-hero-actions">
                <button
                  type="button"
                  className="st-btn st-btn-primary"
                  onClick={() => navigate('scanner')}
                >
                  <ScanLine size={16} /> Start scanning
                </button>
                <button
                  type="button"
                  className="st-btn"
                  onClick={() => navigate('optimizer')}
                >
                  <FileDown size={16} /> Optimize PDF
                </button>
              </div>
            </section>

            <section className="st-bento" aria-label="Document preparation tools">
              <button
                type="button"
                className="st-spotlight"
                data-tool-card="scanner"
                onClick={() => navigate('scanner')}
              >
                <div>
                  <div className="st-spotlight-top">
                    <span className="st-spotlight-badge">
                      <ScanLine size={13} /> Featured · Local OpenCV
                    </span>
                    <kbd className="st-kbd st-kbd-dark">1</kbd>
                  </div>
                  <h2>Smart Document Scanner</h2>
                  <p>
                    Automatically detect page edges, remove desk or fabric backgrounds, straighten
                    perspective, and export clean Normal or Enhanced PDFs.
                  </p>

                  <div className="st-scan-art" aria-hidden="true">
                    <div className="st-art-sheet">
                      <span className="st-art-label">Before</span>
                      <span className="st-art-line" />
                      <span className="st-art-line st-art-line-short" />
                      <span className="st-art-line" />
                      <span className="st-art-line st-art-line-short" />
                    </div>
                    <div className="st-art-sheet-clean">
                      <span className="st-art-label st-art-label-clean">Scanned</span>
                      <span className="st-art-line st-art-line-accent" />
                      <span className="st-art-line st-art-line-clean" />
                      <span className="st-art-line st-art-line-clean st-art-line-short" />
                      <span className="st-art-line st-art-line-clean" />
                    </div>
                  </div>
                </div>

                <div>
                  <div className="st-spotlight-chips">
                    <span>Auto crop</span>
                    <span>Perspective fix</span>
                    <span>Normal &amp; Enhanced</span>
                    <span>Batch PDF</span>
                  </div>
                  <span className="st-spotlight-cta">
                    Open Smart Scanner <ArrowRight size={16} />
                  </span>
                </div>
              </button>

              <div className="st-bento-grid">
                {COMPANION_TOOLS.map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      className="st-card"
                      data-tool-card={tool.id}
                      onClick={() => navigate(tool.id)}
                    >
                      <div className="st-card-top">
                        <span
                          className={`st-card-icon ${tool.tone === 'coral' ? 'st-card-icon-coral' : ''}`}
                          aria-hidden="true"
                        >
                          <Icon size={21} />
                        </span>
                        <kbd className="st-kbd">{tool.shortcut}</kbd>
                      </div>
                      <h2>{tool.title}</h2>
                      <p>{tool.shortDesc}</p>
                      <div className="st-card-foot">
                        <span className="st-badge-muted">{tool.badge}</span>
                        <span>
                          {tool.cta} <ArrowRight size={14} className="st-inline-icon" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="st-trust-grid" aria-label="Privacy and quality guarantees">
              <div className="st-trust-item">
                <ShieldCheck size={19} className="st-trust-icon" aria-hidden="true" />
                <div>
                  <strong>Private by design</strong>
                  <span>Files never leave your device or touch external servers.</span>
                </div>
              </div>
              <div className="st-trust-item">
                <HardDrive size={19} className="st-trust-icon" aria-hidden="true" />
                <div>
                  <strong>Originals untouched</strong>
                  <span>Nothing runs automatically on upload or overwrites source files.</span>
                </div>
              </div>
              <div className="st-trust-item">
                <Printer size={19} className="st-trust-icon" aria-hidden="true" />
                <div>
                  <strong>Print-ready outputs</strong>
                  <span>A4, A3, Letter, Legal, and custom sheet layouts with crisp scaling.</span>
                </div>
              </div>
            </section>
          </>
        ) : (
          <>
            <nav className="st-breadcrumb" aria-label="Breadcrumb">
              <button type="button" className="st-link-btn" onClick={() => navigate(null)}>
                Workspace
              </button>
              <ChevronRight size={14} aria-hidden="true" />
              <span aria-current="page">{current.title}</span>
            </nav>

            <div className="st-tool-head">
              <div className="st-tool-head-main">
                <span className="st-tool-head-icon" aria-hidden="true">
                  <current.icon size={22} />
                </span>
                <div>
                  <h1>{current.title}</h1>
                  <p>{current.fullDesc}</p>
                </div>
              </div>
              <span className="st-pill">{current.badge}</span>
            </div>

            {renderTool(current.id)}
          </>
        )}
      </main>

      <footer className="st-footer">
        <div className="st-footer-inner">
          <span>DocPrep Studio — Local-only document &amp; print preparation workspace.</span>
          <span>Press 1–5 to switch tools · Esc for home</span>
        </div>
      </footer>
    </div>
  );
}
