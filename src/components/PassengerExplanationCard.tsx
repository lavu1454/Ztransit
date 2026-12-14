import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  HelpCircle,
  Info,
  Radio,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { useState } from 'react';
import type {
  ExplanationSeverity,
  PassengerExplanation,
} from '../../shared/explanations.ts';
import type { SupportedLang } from '../../shared/types.ts';

function getPalette(severity: ExplanationSeverity): {
  bg: string;
  fg: string;
  border: string;
  Icon: typeof AlertTriangle;
} {
  switch (severity) {
    case 'high':
      return {
        bg: 'var(--error-bg)',
        fg: 'var(--error)',
        border: 'var(--error-border)',
        Icon: ShieldAlert,
      };
    case 'medium':
      return {
        bg: 'var(--warn-bg)',
        fg: 'var(--warn)',
        border: 'var(--warn-border)',
        Icon: AlertTriangle,
      };
    case 'clear':
      return {
        bg: 'var(--live-bg)',
        fg: 'var(--live)',
        border: 'var(--live-border)',
        Icon: CheckCircle2,
      };
    case 'unknown':
      return {
        bg: 'var(--unavail-bg)',
        fg: 'var(--unavail)',
        border: 'var(--unavail-border)',
        Icon: WifiOff,
      };
    case 'info':
    default:
      return {
        bg: 'var(--info-bg)',
        fg: 'var(--info)',
        border: 'var(--info-border)',
        Icon: Info,
      };
  }
}

export interface PassengerExplanationCardProps {
  explanation: PassengerExplanation;
  lang: SupportedLang;
  onAction?: () => void;
  actionLabelOverride?: string;
  actionBusy?: boolean;
  defaultDetailsOpen?: boolean;
  compact?: boolean;
  extraDetails?: React.ReactNode;
}

export function PassengerExplanationCard({
  explanation,
  lang,
  onAction,
  actionLabelOverride,
  actionBusy = false,
  defaultDetailsOpen = false,
  compact = false,
  extraDetails,
}: PassengerExplanationCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(defaultDetailsOpen);
  const palette = getPalette(explanation.severity);
  const Icon =
    explanation.confidenceTier === 'INFERRED' && explanation.severity === 'medium'
      ? Radio
      : palette.Icon;

  const isTa = lang === 'ta';
  const labels = isTa
    ? {
        where: 'எங்கே',
        impact: 'பயண தாக்கம்',
        certainty: 'நம்பகத்தன்மை',
        unknown: 'தெரியாதவை / வரம்புகள்',
        evidence: 'ஆதாரங்கள்',
        freshness: 'தரவு புதுப்பிப்பு',
        technical: 'தொழில்நுட்ப விவரங்கள்',
        viewDetails: 'விவரங்களைப் பார்க்க',
        hideDetails: 'விவரங்களை மறை',
        sourcePost: 'அதிகாரப்பூர்வ அறிவிப்பைப் பார்க்க',
      }
    : {
        where: 'Where',
        impact: 'What this means for your trip',
        certainty: 'How certain this is',
        unknown: 'What we do not know',
        evidence: 'Supporting evidence',
        freshness: 'How recent',
        technical: 'Technical details',
        viewDetails: 'View details',
        hideDetails: 'Hide details',
        sourcePost: 'View original announcement',
      };

  const actionText = actionLabelOverride || explanation.nextAction;

  return (
    <article
      style={{
        backgroundColor: 'var(--surface)',
        borderColor: palette.border,
      }}
      className={`border rounded-xl ${compact ? 'p-3' : 'p-4'} space-y-2.5`}
      aria-label={explanation.title}
    >
      {/* Top row: Icon + plain status label + freshness (unboxed clean metadata) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          style={{ color: palette.fg }}
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold"
        >
          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{explanation.statusBadge}</span>
        </div>
        <span style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
          {explanation.freshnessText}
        </span>
      </div>

      {/* 1. What happened */}
      <div className="space-y-1">
        <h3 style={{ color: 'var(--ink)' }} className={`${compact ? 'text-sm' : 'text-[15px]'} font-semibold leading-snug`}>
          {explanation.title}
        </h3>
        <p style={{ color: 'var(--ink)' }} className="text-[13px] leading-relaxed">
          {explanation.whatHappened}
        </p>
      </div>

      {/* 2. Where + 3. Journey impact */}
      <div
        style={{ backgroundColor: 'var(--surface-subtle)', borderColor: 'var(--divider)' }}
        className="border rounded-lg px-3 py-2 space-y-1 text-[13px]"
      >
        <div>
          <span style={{ color: 'var(--muted)' }} className="font-medium">
            {labels.where}:{' '}
          </span>
          <span style={{ color: 'var(--ink)' }}>{explanation.whereItHappened}</span>
        </div>
        <div>
          <span style={{ color: 'var(--muted)' }} className="font-medium">
            {labels.impact}:{' '}
          </span>
          <span style={{ color: 'var(--ink)' }}>{explanation.journeyImpact}</span>
        </div>
      </div>

      {/* 6. Certainty & 7. Uncertainty (plain-language honesty) */}
      {explanation.uncertaintyNote ? (
        <div
          style={{
            backgroundColor: explanation.severity === 'clear' ? 'var(--surface-subtle)' : 'var(--warn-bg)',
            borderColor: explanation.severity === 'clear' ? 'var(--divider)' : 'var(--warn-border)',
            color: explanation.severity === 'clear' ? 'var(--muted)' : 'var(--warn)',
          }}
          className="border rounded-lg px-3 py-2 text-[12px] flex items-start gap-2 leading-snug"
        >
          <HelpCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{explanation.uncertaintyNote}</span>
        </div>
      ) : null}

      {/* Primary Action + Progressive Disclosure Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-2">
          {onAction && actionText ? (
            <button
              type="button"
              disabled={actionBusy}
              onClick={onAction}
              className="cw-btn-primary min-h-[40px] px-3.5 text-[13px] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>{actionText}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ) : null}
          {explanation.sourceUrl ? (
            <a
              href={explanation.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--blue)' }}
              className="min-h-[40px] px-2 text-[13px] font-medium inline-flex items-center gap-1 hover:underline"
            >
              <span>{labels.sourcePost}</span>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </div>

        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((p) => !p)}
          style={{ color: 'var(--blue)' }}
          className="min-h-[40px] px-2.5 text-[13px] font-medium inline-flex items-center gap-1 rounded-md hover:underline whitespace-nowrap"
        >
          <span>{detailsOpen ? labels.hideDetails : labels.viewDetails}</span>
          {detailsOpen ? (
            <ChevronUp className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Expandable Evidence, Certainty, Freshness & Technical Details */}
      {detailsOpen ? (
        <div
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
          }}
          className="border rounded-lg p-3 space-y-2.5 text-[13px]"
        >
          <div className="space-y-1">
            <div style={{ color: 'var(--ink)' }} className="font-semibold text-[12px]">
              {labels.certainty}
            </div>
            <p style={{ color: 'var(--ink)' }} className="text-[12px] leading-snug">
              <strong>{explanation.certaintyLabel}:</strong> {explanation.certaintyText}
            </p>
          </div>

          {explanation.evidenceItems.length > 0 ? (
            <div className="space-y-1 pt-2 border-t" style={{ borderColor: 'var(--divider)' }}>
              <div style={{ color: 'var(--ink)' }} className="font-semibold text-[12px]">
                {labels.evidence}
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
                {explanation.evidenceItems.map((item, idx) => (
                  <div key={idx} className="flex flex-wrap gap-1">
                    <dt style={{ color: 'var(--muted)' }}>{item.label}:</dt>
                    <dd style={{ color: 'var(--ink)' }} className="font-medium tabular-nums">
                      {item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}

          {extraDetails}

          {explanation.technicalDetails && explanation.technicalDetails.length > 0 ? (
            <div className="space-y-1 pt-2 border-t" style={{ borderColor: 'var(--divider)' }}>
              <div style={{ color: 'var(--muted)' }} className="font-semibold text-[12px]">
                {labels.technical}
              </div>
              <ul
                style={{ color: 'var(--muted)' }}
                className="space-y-0.5 text-[11px] font-mono tabular-nums break-words"
              >
                {explanation.technicalDetails.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
