import { useState } from 'react';

interface Props {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
}

/**
 * Smooth before/after comparison wipe using CSS clip-path (GPU-light, reduced-motion safe).
 */
export function ComparisonWipe({
  beforeUrl,
  afterUrl,
  beforeLabel = 'Original',
  afterLabel = 'Result',
}: Props) {
  const [pos, setPos] = useState(50);

  return (
    <div>
      <div className="st-wipe-box">
        <img src={beforeUrl} alt={beforeLabel} />
        <div
          className="st-wipe-after"
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        >
          <img src={afterUrl} alt={afterLabel} />
        </div>
        <div className="st-wipe-handle" style={{ left: `${pos}%` }}>
          <div className="st-wipe-knob" aria-hidden="true">↔</div>
        </div>
        <span className="st-wipe-label" style={{ left: 10 }}>{afterLabel}</span>
        <span className="st-wipe-label" style={{ right: 10 }}>{beforeLabel}</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={pos}
        aria-label="Comparison wipe slider"
        className="st-wipe-slider"
        onChange={(e) => setPos(Number(e.target.value))}
      />
    </div>
  );
}
