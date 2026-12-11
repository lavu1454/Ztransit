import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';

const INTRO_SESSION_KEY = 'ztransit-clearway-intro-seen';

export function IntroJourneyOverlay() {
  const { lang, reduceMotion } = useTransit();
  const t = COPY[lang];

  const [visible, setVisible] = useState<boolean>(() => {
    try {
      if (reduceMotion) return false;
      if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        return false;
      }
      return sessionStorage.getItem(INTRO_SESSION_KEY) !== '1';
    } catch {
      return false;
    }
  });

  const dismiss = useCallback(() => {
    setVisible(false);
    try {
      sessionStorage.setItem(INTRO_SESSION_KEY, '1');
    } catch {
      // ignore storage failure
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    if (reduceMotion) {
      dismiss();
      return;
    }

    const timer = window.setTimeout(dismiss, 1750);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, reduceMotion, dismiss]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="ztransit-opening-story"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] } }}
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          role="dialog"
          aria-modal="false"
          aria-label="ZTransit introduction"
          style={{ backgroundColor: 'var(--bg)', color: 'var(--ink)' }}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center px-6 select-none"
        >
          <div className="absolute top-4 right-4 sm:top-6 sm:right-6">
            <button
              type="button"
              onClick={dismiss}
              className="cw-btn-secondary min-h-[44px] px-4 text-sm font-medium inline-flex items-center gap-2"
            >
              {t.common.skipIntro}
            </button>
          </div>

          <div className="w-full max-w-md flex flex-col items-center text-center gap-6">
            {/* Logo & wordmark reveal */}
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
              className="flex items-center gap-3"
            >
              <div
                style={{ backgroundColor: 'var(--navy)', color: 'var(--on-navy)' }}
                className="w-11 h-11 rounded-[10px] flex items-center justify-center shadow-sm"
                aria-hidden="true"
              >
                <svg viewBox="0 0 28 28" className="w-6 h-6" fill="none">
                  <path
                    d="M5 19.5C9 19.5 11.5 9.5 17 9.5C20 9.5 21.5 12 23 12"
                    stroke="#34B7C5"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                  <circle cx="5.5" cy="19.5" r="2.2" fill="#FFFFFF" />
                  <circle cx="22.5" cy="12" r="2.5" fill="#5B93E8" stroke="#FFFFFF" strokeWidth="1.2" />
                </svg>
              </div>
              <div className="text-left">
                <div className="font-display text-2xl font-semibold tracking-tight leading-none">
                  ZTransit
                </div>
                <div style={{ color: 'var(--muted)' }} className="text-[13px] mt-1 font-medium">
                  Chennai Public Transit Assistant
                </div>
              </div>
            </motion.div>

            {/* Curved Teal Route Line & Minimal Bus Glide */}
            <div className="w-full max-w-[340px]" aria-hidden="true">
              <svg viewBox="0 0 340 96" className="w-full h-24 overflow-visible" fill="none">
                {/* Base subtle track */}
                <path
                  d="M 24 68 C 96 68, 128 28, 212 30 C 262 31, 286 48, 314 48"
                  stroke="var(--divider)"
                  strokeWidth="4"
                  strokeLinecap="round"
                />

                {/* Animated teal route line */}
                <motion.path
                  d="M 24 68 C 96 68, 128 28, 212 30 C 262 31, 286 48, 314 48"
                  stroke="var(--teal)"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 1.05, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
                />

                {/* Origin dot */}
                <motion.circle
                  cx="24"
                  cy="68"
                  r="6"
                  fill="var(--surface)"
                  stroke="var(--navy)"
                  strokeWidth="3"
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ duration: 0.25, delay: 0.1 }}
                />

                {/* Minimal illustrated city bus gliding along route waypoints */}
                <motion.g
                  initial={{ x: 10, y: 50, opacity: 0 }}
                  animate={{
                    x: [10, 108, 198, 288],
                    y: [50, 22, 14, 30],
                    opacity: [0, 1, 1, 1],
                  }}
                  transition={{
                    duration: 1.15,
                    delay: 0.22,
                    times: [0, 0.35, 0.72, 1],
                    ease: [0.22, 1, 0.36, 1],
                  }}
                >
                  <rect
                    x="0"
                    y="0"
                    width="34"
                    height="18"
                    rx="4"
                    fill="var(--navy)"
                    stroke="var(--surface)"
                    strokeWidth="1.5"
                  />
                  <rect x="4" y="4" width="7" height="6" rx="1" fill="#E6EBF2" />
                  <rect x="13" y="4" width="7" height="6" rx="1" fill="#E6EBF2" />
                  <rect x="22" y="4" width="8" height="6" rx="1" fill="#34B7C5" />
                  <circle cx="8" cy="18" r="2.8" fill="var(--ink)" stroke="var(--surface)" strokeWidth="1" />
                  <circle cx="26" cy="18" r="2.8" fill="var(--ink)" stroke="var(--surface)" strokeWidth="1" />
                </motion.g>

                {/* Destination pin reveal */}
                <motion.g
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.32, delay: 1.15, ease: [0.16, 1, 0.3, 1] }}
                >
                  <circle
                    cx="314"
                    cy="48"
                    r="11"
                    fill="var(--info-bg)"
                    stroke="var(--blue)"
                    strokeWidth="2.5"
                  />
                  <circle cx="314" cy="48" r="4.5" fill="var(--blue)" />
                </motion.g>
              </svg>
            </div>

            <motion.p
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: 0.45 }}
              style={{ color: 'var(--muted)' }}
              className="text-sm font-medium"
            >
              The Journey Begins · Verified MTC & CMRL Transit
            </motion.p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
