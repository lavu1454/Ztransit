import { Activity, AlertTriangle, Clock, HelpCircle, WifiOff } from 'lucide-react';
import type { DataStatus } from '../../shared/types.ts';

interface StatusConfig {
  label: string;
  bgVar: string;
  fgVar: string;
  borderVar: string;
  Icon: typeof Clock;
}

const STATUS_MAP: Record<DataStatus, StatusConfig> = {
  LIVE: {
    label: 'LIVE',
    bgVar: 'var(--live-bg)',
    fgVar: 'var(--live)',
    borderVar: 'var(--live-border)',
    Icon: Activity,
  },
  PREDICTED: {
    label: 'PREDICTED',
    bgVar: 'var(--info-bg)',
    fgVar: 'var(--info)',
    borderVar: 'var(--info-border)',
    Icon: Activity,
  },
  SCHEDULED: {
    label: 'SCHEDULED',
    bgVar: 'var(--info-bg)',
    fgVar: 'var(--info)',
    borderVar: 'var(--info-border)',
    Icon: Clock,
  },
  STALE: {
    label: 'STALE',
    bgVar: 'var(--warn-bg)',
    fgVar: 'var(--warn)',
    borderVar: 'var(--warn-border)',
    Icon: AlertTriangle,
  },
  UNAVAILABLE: {
    label: 'UNAVAILABLE',
    bgVar: 'var(--error-bg)',
    fgVar: 'var(--error)',
    borderVar: 'var(--error-border)',
    Icon: WifiOff,
  },
  UNMATCHED: {
    label: 'NOT MATCHED TO TRIP',
    bgVar: 'var(--unavail-bg)',
    fgVar: 'var(--unavail)',
    borderVar: 'var(--unavail-border)',
    Icon: HelpCircle,
  },
};

export interface StatusBadgeProps {
  status: DataStatus;
  detail?: string | null;
  source?: string | null;
  ageSec?: number | null;
  delaySec?: number | null;
}

export function StatusBadge({
  status,
  detail,
  source,
  ageSec,
  delaySec,
}: StatusBadgeProps) {
  const cfg = STATUS_MAP[status] || STATUS_MAP.UNAVAILABLE;
  const Icon = cfg.Icon;

  let computedLabel = cfg.label;
  if (status === 'LIVE' && ageSec != null) {
    computedLabel = `LIVE · updated ${ageSec}s ago`;
  } else if (status === 'STALE' && ageSec != null) {
    const mins = Math.max(1, Math.round(ageSec / 60));
    computedLabel = `STALE · last seen ${mins} min ago`;
  }

  const extraParts: string[] = [];
  if (delaySec != null && Math.abs(delaySec) >= 60) {
    const mins = Math.round(delaySec / 60);
    extraParts.push(`${mins > 0 ? '+' : ''}${mins}m delay`);
  }
  if (detail) extraParts.push(detail);
  if (source) extraParts.push(`Source: ${source}`);

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span
        role="status"
        style={{
          backgroundColor: cfg.bgVar,
          color: cfg.fgVar,
          borderColor: cfg.borderVar,
        }}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[13px] leading-tight font-mono font-semibold border rounded-md whitespace-nowrap tabular-nums"
      >
        {status === 'LIVE' ? (
          <span className="cw-live-dot shrink-0" aria-hidden="true" />
        ) : (
          <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{computedLabel}</span>
      </span>
      {extraParts.length > 0 ? (
        <span
          style={{ color: 'var(--muted)' }}
          className="text-[13px] leading-snug tabular-nums"
        >
          {extraParts.join(' · ')}
        </span>
      ) : null}
    </span>
  );
}

export const DataStatusLabel = StatusBadge;
