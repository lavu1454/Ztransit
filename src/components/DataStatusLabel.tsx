import { Activity, AlertTriangle, Clock, HelpCircle, WifiOff } from 'lucide-react';
import { explainDataStatus } from '../../shared/explanations.ts';
import type { DataStatus, SupportedLang } from '../../shared/types.ts';
import { useTransit } from '../context/TransitContext.tsx';

interface StatusConfig {
  bgVar: string;
  fgVar: string;
  borderVar: string;
  Icon: typeof Clock;
}

const STATUS_MAP: Record<DataStatus, StatusConfig> = {
  LIVE: {
    bgVar: 'var(--live-bg)',
    fgVar: 'var(--live)',
    borderVar: 'var(--live-border)',
    Icon: Activity,
  },
  PREDICTED: {
    bgVar: 'var(--info-bg)',
    fgVar: 'var(--info)',
    borderVar: 'var(--info-border)',
    Icon: Activity,
  },
  SCHEDULED: {
    bgVar: 'var(--info-bg)',
    fgVar: 'var(--info)',
    borderVar: 'var(--info-border)',
    Icon: Clock,
  },
  STALE: {
    bgVar: 'var(--warn-bg)',
    fgVar: 'var(--warn)',
    borderVar: 'var(--warn-border)',
    Icon: AlertTriangle,
  },
  UNAVAILABLE: {
    bgVar: 'var(--error-bg)',
    fgVar: 'var(--error)',
    borderVar: 'var(--error-border)',
    Icon: WifiOff,
  },
  UNMATCHED: {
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
  lang?: SupportedLang;
}

export function StatusBadge({
  status,
  detail,
  source,
  ageSec,
  delaySec,
  lang: langProp,
}: StatusBadgeProps) {
  const { lang: ctxLang } = useTransit();
  const lang = langProp ?? ctxLang;
  const cfg = STATUS_MAP[status] || STATUS_MAP.UNAVAILABLE;
  const Icon = cfg.Icon;
  const plain = explainDataStatus(status, lang, { ageSec });

  const extraParts: string[] = [];
  if (delaySec != null && Math.abs(delaySec) >= 60) {
    const mins = Math.round(delaySec / 60);
    extraParts.push(
      lang === 'ta'
        ? `${mins > 0 ? `+${mins} நிமிடம் தாமதம்` : `${Math.abs(mins)} நிமிடம் விரைவு`}`
        : `${mins > 0 ? `+${mins} min late` : `${Math.abs(mins)} min early`}`
    );
  }
  if (detail) extraParts.push(detail);
  if (source) {
    extraParts.push(lang === 'ta' ? `மூலம்: ${source}` : `Source: ${source}`);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span
        role="status"
        title={plain.description}
        style={{
          backgroundColor: cfg.bgVar,
          color: cfg.fgVar,
          borderColor: cfg.borderVar,
        }}
        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[12px] leading-tight font-semibold border rounded-md whitespace-nowrap tabular-nums"
      >
        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{plain.label}</span>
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
