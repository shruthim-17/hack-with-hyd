/**
 * Ember Console motion presets for `motion/react`.
 * Values mirror the CSS tokens in tokens.css (--duration-*, --ease-*).
 * Always pair with `useReducedMotion()`; use `reducedVariants` when it returns true.
 */

export type CubicBezier = readonly [number, number, number, number];

/** Seconds (motion/react uses seconds). */
export const durations = {
  fast: 0.15,
  base: 0.2,
  slow: 0.25,
  panel: 0.4,
  countUp: 0.8,
  rebirth: 0.9,
} as const;

export const easings = {
  out: [0.22, 1, 0.36, 1],
  inOut: [0.65, 0, 0.35, 1],
  in: [0.55, 0, 1, 0.45],
} as const satisfies Record<string, CubicBezier>;

export const stagger = {
  staggerChildren: 0.03,
  delayChildren: 0,
} as const;

export const transitions = {
  fast: { duration: durations.fast, ease: easings.out },
  base: { duration: durations.base, ease: easings.out },
  panel: { duration: durations.panel, ease: easings.out },
  exit: { duration: durations.fast, ease: easings.in },
} as const;

interface VariantSet {
  readonly hidden: Readonly<Record<string, number>>;
  readonly visible: Readonly<Record<string, unknown>>;
  readonly exit?: Readonly<Record<string, unknown>>;
}

/** Generic enter: fade + 6px rise. */
export const fadeUp = {
  hidden: { opacity: 0, y: 6 },
  visible: { opacity: 1, y: 0, transition: transitions.base },
  exit: { opacity: 0, y: 4, transition: transitions.exit },
} as const satisfies VariantSet;

export const fadeIn = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: transitions.fast },
  exit: { opacity: 0, transition: transitions.exit },
} as const satisfies VariantSet;

/** Side panels / drawers sliding in from the right. */
export const panelRight = {
  hidden: { opacity: 0, x: 24 },
  visible: { opacity: 1, x: 0, transition: transitions.panel },
  exit: { opacity: 0, x: 16, transition: transitions.exit },
} as const satisfies VariantSet;

/** Dialogs / command palette. */
export const scaleIn = {
  hidden: { opacity: 0, scale: 0.97 },
  visible: { opacity: 1, scale: 1, transition: transitions.base },
  exit: { opacity: 0, scale: 0.98, transition: transitions.exit },
} as const satisfies VariantSet;

/** Parent container for staggered lists (30ms per child). */
export const listContainer = {
  hidden: {},
  visible: { transition: stagger },
} as const;

/** Reduced-motion replacement: opacity only, near-instant. */
export const reducedVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.01 } },
  exit: { opacity: 0, transition: { duration: 0.01 } },
} as const satisfies VariantSet;

/**
 * Rebirth moment colour stops (ember -> gold -> sage), as CSS variables.
 * Total under 900ms, transform/opacity only. Skip entirely under reduced motion.
 */
export const rebirth = {
  duration: durations.rebirth,
  colors: ['var(--ember)', 'var(--gold)', 'var(--sage)'],
  times: [0, 0.45, 1],
  particleCount: 14,
  riseDistance: 48,
  ease: easings.out,
} as const;

/** Flight Path stage activation. */
export const stagePulse = {
  scale: [1, 1.18, 1],
  transition: { duration: durations.slow, ease: easings.out },
} as const;
