import { useEffect, useState } from 'react';
import type { DataStatus } from '../../shared/types.ts';

interface ArrivalCountdownProps {
  scheduledDeparture: string;
  predictedDeparture: string | null;
  serviceDate: string;
  status: DataStatus;
  delaySec: number | null;
}

function getTodayChennaiDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getNowChennaiSeconds(): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const s = Number(parts.find((p) => p.type === 'second')?.value ?? 0);
  return h * 3600 + m * 60 + s;
}

function parseHmsToSeconds(hms: string): number | null {
  const clean = hms.trim().split(' ')[0];
  const segments = clean.split(':').map(Number);
  if (segments.length < 2 || segments.some((n) => Number.isNaN(n))) return null;
  const [h, m, s = 0] = segments;
  return h * 3600 + m * 60 + s;
}

export function ArrivalCountdown({
  scheduledDeparture,
  predictedDeparture,
  serviceDate,
  status,
  delaySec,
}: ArrivalCountdownProps) {
  const [nowSec, setNowSec] = useState<number>(getNowChennaiSeconds);

  const isToday = serviceDate === getTodayChennaiDate();
  const isPredicted = Boolean(predictedDeparture && (status === 'PREDICTED' || status === 'LIVE'));
  const targetClock = isPredicted && predictedDeparture ? predictedDeparture : scheduledDeparture;
  const targetSec = parseHmsToSeconds(targetClock);

  useEffect(() => {
    if (!isToday || targetSec === null) return;
    const timer = setInterval(() => {
      setNowSec(getNowChennaiSeconds());
    }, 15000);
    return () => clearInterval(timer);
  }, [isToday, targetSec]);

  const diffMin = isToday && targetSec !== null ? Math.round((targetSec - nowSec) / 60) : null;
  const showCountdown = diffMin !== null && diffMin >= -1 && diffMin <= 90;
  const isApproaching = showCountdown && diffMin <= 5;

  return (
    <div className="space-y-0.5 tabular-nums">
      {showCountdown ? (
        <div className="flex items-center gap-2">
          <span
            style={{
              color: isApproaching
                ? isPredicted
                  ? 'var(--live)'
                  : 'var(--blue)'
                : isPredicted
                  ? 'var(--info)'
                  : 'var(--ink)',
            }}
            className="font-mono text-sm font-semibold"
          >
            {diffMin <= 0 ? 'Due now' : `In ${diffMin} min`}
          </span>
          <span
            style={{ color: 'var(--muted)' }}
            className="text-[13px] font-mono"
          >
            ({targetClock})
          </span>
        </div>
      ) : (
        <div
          style={{ color: isPredicted ? 'var(--info)' : 'var(--ink)' }}
          className="font-mono text-sm font-semibold"
        >
          {targetClock}
        </div>
      )}

      <div style={{ color: 'var(--muted)' }} className="text-[13px]">
        {isPredicted ? (
          <span>
            Predicted{delaySec != null ? ` (${delaySec >= 0 ? '+' : ''}${Math.round(delaySec / 60)}m vs sched)` : ''}
          </span>
        ) : (
          <span>Scheduled</span>
        )}
      </div>
    </div>
  );
}
