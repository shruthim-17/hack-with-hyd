import { motion, useReducedMotion } from 'motion/react';
import { easings } from '@/design/motion';

/** Six strokes: an upward pulse line whose peak opens into wings. Stroke-draws on mount. */
const STROKES = [
  'M4 32 H14 L18 25 L22 37 L27 9 L31 32 H44',
  'M27 9 L16 3',
  'M27 9 L38 3',
  'M18 25 L9 17',
  'M31 32 L39 22',
  'M22 37 L26 44',
];

export function PhoenixMark({
  size = 28,
  animate = true,
  className,
}: {
  size?: number;
  animate?: boolean;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const draw = animate && !reduce;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      role="img"
      aria-label="Phoenix"
      className={className}
    >
      {STROKES.map((d, i) => (
        <motion.path
          key={d}
          d={d}
          stroke={i === 0 ? 'var(--ember)' : 'var(--gold)'}
          strokeWidth={i === 0 ? 3 : 2.25}
          strokeLinecap="square"
          strokeLinejoin="miter"
          initial={draw ? { pathLength: 0, opacity: 0 } : false}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{
            duration: i === 0 ? 0.7 : 0.35,
            delay: i === 0 ? 0 : 0.45 + i * 0.07,
            ease: easings.out,
          }}
        />
      ))}
    </svg>
  );
}

/** Deccan four-arch lattice, ~4% opacity, slow 60s drift. Decorative: hidden for reduced motion. */
export function DeccanLattice() {
  return (
    <div
      aria-hidden
      data-motion="decorative"
      className="pointer-events-none absolute inset-0 overflow-hidden opacity-[0.05]"
    >
      <svg className="absolute -inset-[20%] h-[140%] w-[140%] motion-safe:animate-[lattice-drift_60s_linear_infinite]">
        <defs>
          <pattern id="deccan-arch" width="96" height="96" patternUnits="userSpaceOnUse">
            <g fill="none" stroke="var(--text)" strokeWidth="1">
              <path d="M0 96 V48 Q0 24 24 12 Q48 24 48 48 V96" />
              <path d="M48 96 V48 Q48 24 72 12 Q96 24 96 48 V96" />
              <path d="M0 48 Q24 36 48 48 Q72 36 96 48" />
              <path d="M24 12 V0 M72 12 V0" />
              <circle cx="48" cy="48" r="6" />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#deccan-arch)" />
      </svg>
    </div>
  );
}
