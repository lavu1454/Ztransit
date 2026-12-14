import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Radio,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import {
  explainConfidenceTier,
  explainFeedStatus,
  explainFriendlySourceName,
  explainRouteVerification,
  formatChennaiTime,
  getSafeExternalUrl,
} from '../../shared/explanations.ts';
import type {
  NormalizedDisruptionSignal,
  RouteVerificationResult,
  SignalConfidenceTier,
  SupportedLang,
} from '../../shared/types.ts';
import { useTransit } from '../context/TransitContext.tsx';
import { PassengerExplanationCard } from './PassengerExplanationCard.tsx';

function getTierPalette(tier: SignalConfidenceTier, isClearVerdict: boolean): {
  bg: string;
  fg: string;
  border: string;
  Icon: typeof Activity;
} {
  if (tier === 'UNKNOWN') {
    return {
      bg: 'var(--unavail-bg)',
      fg: 'var(--unavail)',
      border: 'var(--unavail-border)',
      Icon: WifiOff,
    };
  }
  if (isClearVerdict) {
    return {
      bg: 'var(--live-bg)',
      fg: 'var(--live)',
      border: 'var(--live-border)',
      Icon: CheckCircle2,
    };
  }
  if (tier === 'CONFIRMED') {
    return {
      bg: 'var(--error-bg)',
      fg: 'var(--error)',
      border: 'var(--error-border)',
      Icon: ShieldAlert,
    };
  }
  if (tier === 'REPORTED') {
    return {
      bg: 'var(--error-bg)',
      fg: 'var(--error)',
      border: 'var(--error-border)',
      Icon: AlertTriangle,
    };
  }
  return {
    bg: 'var(--warn-bg)',
    fg: 'var(--warn)',
    border: 'var(--warn-border)',
    Icon: Radio,
  };
}

export function ConfidenceTierBadge({
  tier,
  labelOverride,
  lang: langProp,
}: {
  tier: SignalConfidenceTier;
  labelOverride?: string;
  lang?: SupportedLang;
}) {
  const { lang: ctxLang } = useTransit();
  const lang = langProp ?? ctxLang;
  const palette = getTierPalette(tier, false);
  const Icon = palette.Icon;
  const plain = explainConfidenceTier(tier, lang);

  return (
    <span
      title={plain.explanation}
      style={{
        backgroundColor: palette.bg,
        color: palette.fg,
        borderColor: palette.border,
      }}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[12px] font-medium"
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{labelOverride || plain.label}</span>
    </span>
  );
}

export function RouteVerificationSummaryPill({
  verification,
  lang: langProp,
}: {
  verification: RouteVerificationResult;
  lang?: SupportedLang;
}) {
  const { lang: ctxLang } = useTransit();
  const lang = langProp ?? ctxLang;
  const explanation = explainRouteVerification(verification, lang);
  const isClear = verification.verdict === 'No disruption found in checked sources';
  const palette = getTierPalette(verification.confidenceTier, isClear);
  const Icon = palette.Icon;

  return (
    <div
      style={{ color: palette.fg }}
      className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-medium"
    >
      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="font-semibold">{explanation.statusBadge}</span>
      <span style={{ color: 'var(--muted)' }} className="font-normal">
        · {explanation.certaintyLabel}
      </span>
    </div>
  );
}

export function RouteVerificationDetailPanel({
  verification,
  lang: langProp,
  onAction,
  actionLabelOverride,
  actionBusy,
  compact = false,
}: {
  verification: RouteVerificationResult;
  title?: string;
  lang?: SupportedLang;
  onAction?: () => void;
  actionLabelOverride?: string;
  actionBusy?: boolean;
  compact?: boolean;
}) {
  const { lang: ctxLang } = useTransit();
  const lang = langProp ?? ctxLang;
  const explanation = explainRouteVerification(verification, lang);
  const isTa = lang === 'ta';

  const extraDetails = (
    <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--divider)' }}>
      {/* Sources checked in plain language */}
      <div className="space-y-1">
        <div style={{ color: 'var(--ink)' }} className="text-[12px] font-semibold">
          {isTa ? 'சரிபார்க்கப்பட்ட தரவு மூலங்கள்' : 'Sources checked'}
        </div>
        <ul className="space-y-1 text-[12px]">
          {verification.checkedSources.map((src) => {
            const feedInfo = explainFeedStatus(src.status, lang);
            return (
              <li key={src.id} className="flex flex-wrap items-baseline justify-between gap-2">
                <span style={{ color: 'var(--ink)' }} className="font-medium">
                  {explainFriendlySourceName(src.name, lang)}
                </span>
                <span
                  style={{
                    color: src.checked
                      ? 'var(--live)'
                      : src.status === 'STALE'
                        ? 'var(--warn)'
                        : 'var(--muted)',
                  }}
                  className="text-[12px]"
                >
                  {feedInfo.shortLabel}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Individual Matched Signals (tucked inside View details) */}
      {verification.matchedSignals.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--divider)' }}>
          <div style={{ color: 'var(--ink)' }} className="text-[12px] font-semibold">
            {isTa
              ? `கண்டறியப்பட்ட சான்றுகள் (${verification.matchedSignals.length})`
              : `Detailed signals found (${verification.matchedSignals.length})`}
          </div>
          {verification.matchedSignals.slice(0, 5).map((sig: NormalizedDisruptionSignal) => {
            const safeUrl = getSafeExternalUrl(sig.sourceUrl);
            const sigCert = explainConfidenceTier(sig.confidenceTier, lang);
            return (
              <div
                key={sig.id}
                style={{
                  backgroundColor: 'var(--surface)',
                  borderColor: 'var(--divider)',
                }}
                className="border rounded-md p-2.5 space-y-1 text-[12px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span style={{ color: 'var(--ink)' }} className="font-semibold">
                    {sig.title}
                  </span>
                  <span style={{ color: 'var(--muted)' }} className="text-[11px]">
                    {sigCert.label}
                  </span>
                </div>
                <p style={{ color: 'var(--ink)' }} className="leading-snug">
                  {sig.description}
                </p>
                <div style={{ color: 'var(--muted)' }} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                  <span>
                    {isTa ? 'நேரம்' : 'Observed'}: {formatChennaiTime(sig.observedAtIso, lang)}
                  </span>
                  {sig.matchedGtfsRoutes.length > 0 ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isTa ? 'பேருந்துகள்' : 'Buses'}: {sig.matchedGtfsRoutes.slice(0, 5).join(', ')}
                      </span>
                    </>
                  ) : null}
                  {safeUrl ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: 'var(--blue)' }}
                        className="inline-flex items-center gap-0.5 underline"
                      >
                        {isTa ? 'அறிவிப்பு' : 'Announcement'}
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <PassengerExplanationCard
      explanation={explanation}
      lang={lang}
      onAction={onAction}
      actionLabelOverride={actionLabelOverride}
      actionBusy={actionBusy}
      compact={compact}
      extraDetails={extraDetails}
    />
  );
}
