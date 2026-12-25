/** The motion tokens of `theme/variables.scss`, for movements that start in code (B7.4). */
export const SHORT_MS = 150;
export const MEDIUM_MS = 250;
export const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/** The phone's "reduce motion" setting. The rule in `global.scss` does not reach a movement that starts in code. */
export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
