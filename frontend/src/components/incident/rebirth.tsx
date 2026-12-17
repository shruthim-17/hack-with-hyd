import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { rebirth } from '@/design/motion';
import { cn } from '@/lib/cn';

/**
 * Rebirth moment: when `trigger` changes to a new value, 14 particles rise ~48px while the border
 * goes ember → gold → sage (< 900ms, transform/opacity only). Reduced motion: nothing animates.
 */
export function Rebirth({
  trigger,
  children,
  className,
}: {
  trigger: number | null | undefined;
  children: ReactNode;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const [playing, setPlaying] = useState<number | null>(null);

  useEffect(() => {
    if (!trigger || reduce) return;
    const start = requestAnimationFrame(() => setPlaying(trigger));
    const t = setTimeout(() => setPlaying(null), rebirth.duration * 1000 + 100);
    return () => {
      cancelAnimationFrame(start);
      clearTimeout(t);
    };
  }, [trigger, reduce]);

  return (
    <div className={cn('relative', className)}>
      {children}
      <AnimatePresence>
        {playing ? (
          <motion.div
            key={playing}
            aria-hidden
            data-motion="decorative"
            className="pointer-events-none absolute inset-0 rounded-[inherit] border-2"
            initial={{ opacity: 1, borderColor: rebirth.colors[0] }}
            animate={{ borderColor: [...rebirth.colors], opacity: [1, 1, 0] }}
            exit={{ opacity: 0 }}
            transition={{
              duration: rebirth.duration,
              times: [...rebirth.times],
              ease: rebirth.ease,
            }}
          >
            {Array.from({ length: rebirth.particleCount }, (_, i) => (
              <motion.span
                key={i}
                className={cn(
                  'absolute bottom-2 size-1.5 rounded-full',
                  i % 2 ? 'bg-gold' : 'bg-ember',
                )}
                style={{ left: `${6 + (i * 88) / rebirth.particleCount}%` }}
                initial={{ y: 0, opacity: 0.9, scale: 1 }}
                animate={{ y: -rebirth.riseDistance - (i % 4) * 6, opacity: 0, scale: 0.6 }}
                transition={{
                  duration: rebirth.duration * 0.85,
                  delay: (i % 5) * 0.03,
                  ease: rebirth.ease,
                }}
              />
            ))}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
