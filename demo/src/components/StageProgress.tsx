import { CheckCircle2, Circle, Loader2 } from 'lucide-react';

export interface StageStep {
  id: string;
  label: string;
}

interface Props {
  steps: readonly StageStep[];
  activeIndex: number; // -1 = idle, steps.length = all complete
  failed?: boolean;
}

/**
 * Shared real-stage progress timeline.
 * Advances ONLY when the underlying processing stage confirms completion — never fakes percentages.
 */
export function StageProgress({ steps, activeIndex, failed }: Props) {
  return (
    <div className="st-stages" role="status" aria-live="polite">
      {steps.map((step, idx) => {
        const done = idx < activeIndex;
        const active = idx === activeIndex && !failed;
        return (
          <div
            key={step.id}
            className={`st-stage-item ${done ? 'st-stage-done' : active ? 'st-stage-active' : ''}`}
          >
            {done ? (
              <CheckCircle2 size={16} aria-hidden="true" />
            ) : active ? (
              <Loader2 size={16} className="st-spin" aria-hidden="true" />
            ) : (
              <Circle size={16} aria-hidden="true" />
            )}
            <span>{step.label}</span>
          </div>
        );
      })}
    </div>
  );
}
