import { Clock, LocateFixed, MapPin, RotateCcw, Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { SIMPLE_COPY } from '../../shared/simpleCopy.ts';
import type { CanonicalStop, LocationCandidate, SuggestedPlace } from '../../shared/types.ts';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';

interface LocationSearchInputProps {
  label: string;
  placeholder: string;
  value: LocationCandidate | null;
  onSelect: (loc: LocationCandidate | null) => void;
  onUseMyLocation?: () => void;
  locating?: boolean;
  locationActionLabel?: string;
  suggestedPlaces?: SuggestedPlace[];
  recentPlaces?: LocationCandidate[];
  onRemoveRecent?: (id: string) => void;
  onClearRecent?: () => void;
}

function stopToCandidate(stop: CanonicalStop): LocationCandidate {
  return {
    id: stop.id,
    feedId: stop.feedId,
    sourceStopId: stop.sourceStopId,
    name: stop.stopName,
    lat: stop.stopLat,
    lon: stop.stopLon,
    kind: 'gtfs_stop',
    source: 'Local stop directory',
    confidence: 'exact',
  };
}

function suggestedToCandidate(place: SuggestedPlace): LocationCandidate {
  return {
    id: place.stopId,
    feedId: place.feedId,
    sourceStopId: place.sourceStopId,
    name: place.name,
    lat: place.lat,
    lon: place.lon,
    kind: 'gtfs_stop',
    source: 'SQLite GTFS (MTC)',
    confidence: 'exact',
  };
}

function getFriendlyCandidateTag(
  cand: LocationCandidate,
  tags: { stopTag: string; metroTag: string; placeTag: string }
): string {
  if (cand.feedId === 'cmrl') return tags.metroTag;
  if (cand.kind === 'gtfs_stop') return tags.stopTag;
  return tags.placeTag;
}

export function LocationSearchInput({
  label,
  placeholder,
  value,
  onSelect,
  onUseMyLocation,
  locating = false,
  locationActionLabel,
  suggestedPlaces = [],
  recentPlaces = [],
  onRemoveRecent,
  onClearRecent,
}: LocationSearchInputProps) {
  const { lang } = useTransit();
  const s = COPY[lang].search;
  const p = SIMPLE_COPY[lang].planner;
  const inputId = useId();
  const listboxId = useId();

  const [query, setQuery] = useState(value?.name || '');
  const [focused, setFocused] = useState(false);
  const [candidates, setCandidates] = useState<LocationCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchedAddress, setSearchedAddress] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const userEditingRef = useRef(false);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    if (userEditingRef.current) {
      userEditingRef.current = false;
      return;
    }
    setQuery(value?.name || '');
    setCandidates([]);
    setSearchedAddress(false);
    setError(null);
    setActiveIndex(-1);
  }, [value]);

  // Close focus panels on outside click
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  // Local SQLite stop autocomplete ONLY while typing (NEVER hits Nominatim on autocomplete)
  useEffect(() => {
    if (value) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setCandidates([]);
      setLoading(false);
      return;
    }

    const seq = ++reqSeqRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/search/stops?feed=mtc&limit=6&q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal }
        );
        if (seq !== reqSeqRef.current) return;
        if (res.ok) {
          const data = (await res.json()) as { stops?: CanonicalStop[] };
          const list = (data.stops || []).map(stopToCandidate);
          setCandidates(list);
          setActiveIndex(list.length > 0 ? 0 : -1);
        }
      } catch {
        // aborted or transient network error
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
    }, 180);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, value]);

  // Explicit address search (Nominatim + local DB) ONLY on Search submit / Enter
  const runExplicitSearch = useCallback(
    async (searchTerm: string) => {
      const q = searchTerm.trim();
      if (!q) return;
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError(null);
      setSearchedAddress(true);
      setActiveIndex(-1);
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
        const data = (await res.json()) as {
          candidates?: LocationCandidate[];
          error?: string;
        };
        if (seq !== reqSeqRef.current) return;
        if (!res.ok) {
          setError(
            data.error ||
              (lang === 'ta'
                ? 'இப்போது தேட முடியவில்லை. மீண்டும் முயல்க.'
                : 'Could not search right now. Please try again.')
          );
          setCandidates([]);
        } else {
          const list = data.candidates || [];
          setCandidates(list);
          setActiveIndex(list.length > 0 ? 0 : -1);
        }
      } catch {
        if (seq !== reqSeqRef.current) return;
        setError(
          lang === 'ta'
            ? 'இணைய இணைப்புச் சிக்கல். சிறிது நேரம் கழித்து மீண்டும் முயல்க.'
            : 'Could not reach search right now. Check your connection and try again.'
        );
        setCandidates([]);
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
    },
    [lang]
  );

  function handlePick(cand: LocationCandidate) {
    reqSeqRef.current++;
    onSelect(cand);
    setQuery(cand.name);
    setCandidates([]);
    setActiveIndex(-1);
    setFocused(false);
  }

  const activeValueText = value ? value.name : query;
  const showDropdown = !value && focused && candidates.length > 0;
  const showFocusChips =
    !value &&
    focused &&
    query.trim().length < 2 &&
    (suggestedPlaces.length > 0 || recentPlaces.length > 0);
  const activeOptionId =
    showDropdown && activeIndex >= 0 && activeIndex < candidates.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <div ref={containerRef} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          style={{ color: 'var(--ink)' }}
          className="block text-sm font-medium"
        >
          {label}
        </label>
        {onUseMyLocation ? (
          <button
            type="button"
            onClick={onUseMyLocation}
            disabled={locating}
            style={{ color: 'var(--blue)' }}
            className="min-h-[44px] px-2 text-[13px] font-medium hover:underline inline-flex items-center gap-1.5 rounded-md disabled:opacity-50"
          >
            <LocateFixed className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{locating ? s.locating : locationActionLabel || p.originNearMeDefault}</span>
          </button>
        ) : null}
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <input
            id={inputId}
            type="text"
            role="combobox"
            aria-expanded={showDropdown || showFocusChips}
            aria-controls={showDropdown ? listboxId : undefined}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            value={activeValueText}
            onFocus={() => setFocused(true)}
            onChange={(e) => {
              if (value) {
                userEditingRef.current = true;
                onSelect(null);
              }
              setQuery(e.target.value);
              setFocused(true);
              setSearchedAddress(false);
              setError(null);
              setActiveIndex(-1);
              if (e.target.value.trim().length < 2) {
                setCandidates([]);
              }
            }}
            onKeyDown={(e) => {
              if (showDropdown) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveIndex((prev) => (prev + 1) % candidates.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveIndex((prev) => (prev <= 0 ? candidates.length - 1 : prev - 1));
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setFocused(false);
                  setActiveIndex(-1);
                  return;
                }
                if (e.key === 'Enter' && activeIndex >= 0 && candidates[activeIndex]) {
                  e.preventDefault();
                  handlePick(candidates[activeIndex]);
                  return;
                }
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                void runExplicitSearch(activeValueText);
              }
            }}
            placeholder={placeholder}
            className="cw-input w-full min-h-[46px] pl-3.5 pr-11 text-[15px]"
          />
          {(value || query) && (
            <button
              type="button"
              aria-label={`${s.clearLabel} ${label}`}
              onClick={() => {
                reqSeqRef.current++;
                userEditingRef.current = false;
                onSelect(null);
                setQuery('');
                setCandidates([]);
                setSearchedAddress(false);
                setError(null);
                setActiveIndex(-1);
                setFocused(true);
              }}
              style={{ color: 'var(--muted)' }}
              className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md hover:opacity-80"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setFocused(true);
            void runExplicitSearch(activeValueText);
          }}
          disabled={loading || !activeValueText.trim()}
          aria-label={p.searchAddressAction}
          title={p.searchAddressAction}
          className="cw-btn-secondary min-h-[46px] min-w-[46px] px-3 text-sm inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
          <span className="hidden sm:inline">{loading ? s.searching : s.find}</span>
        </button>
      </div>

      {/* Data-driven SQLite Quick Chips (max 4) + Recent Places — SHOWN ONLY ON FOCUS */}
      {showFocusChips && (
        <div
          style={{
            backgroundColor: 'var(--surface)',
            borderColor: 'var(--divider)',
          }}
          className="border rounded-lg p-3 space-y-2.5 shadow-sm"
        >
          {suggestedPlaces.length > 0 && (
            <div className="space-y-1.5">
              <p style={{ color: 'var(--muted)' }} className="text-xs font-medium">
                {p.popularStops}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestedPlaces.slice(0, 4).map((place) => (
                  <button
                    key={place.stopId}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handlePick(suggestedToCandidate(place))}
                    style={{
                      backgroundColor: 'var(--surface-subtle)',
                      borderColor: 'var(--divider)',
                      color: 'var(--ink)',
                    }}
                    className="min-h-[40px] px-3 rounded-lg border text-xs font-medium hover:border-[var(--blue)] transition-colors inline-flex items-center gap-1.5"
                  >
                    <MapPin className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                    <span>{place.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {recentPlaces.length > 0 && (
            <div
              style={{ borderColor: 'var(--divider)' }}
              className={suggestedPlaces.length > 0 ? 'pt-2 border-t space-y-1' : 'space-y-1'}
            >
              <div className="flex items-center justify-between gap-2">
                <p style={{ color: 'var(--muted)' }} className="text-xs font-medium">
                  {p.recentPlaces}
                </p>
                {onClearRecent && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onClearRecent}
                    style={{ color: 'var(--muted)' }}
                    className="text-xs hover:underline px-1 py-0.5"
                  >
                    {p.clearRecent}
                  </button>
                )}
              </div>
              <div className="space-y-0.5">
                {recentPlaces.slice(0, 3).map((rec) => (
                  <div key={rec.id} className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handlePick(rec)}
                      style={{ color: 'var(--ink)' }}
                      className="flex-1 min-h-[40px] px-2 -mx-2 rounded-md text-left text-sm inline-flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors min-w-0"
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                      <span className="truncate">{rec.name}</span>
                    </button>
                    {onRemoveRecent && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onRemoveRecent(rec.id)}
                        aria-label={`${s.clearLabel} ${rec.name}`}
                        style={{ color: 'var(--muted)' }}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-md hover:opacity-80"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {loading && focused && (
        <div
          aria-live="polite"
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
            color: 'var(--muted)',
          }}
          className="border rounded-lg px-3 py-2 text-[13px]"
        >
          {s.searchingHint}
        </div>
      )}

      {error ? (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--error-bg)',
            borderColor: 'var(--error-border)',
            color: 'var(--error)',
          }}
          className="border rounded-lg px-3 py-2 text-[13px] flex items-center justify-between gap-2"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void runExplicitSearch(activeValueText)}
            className="min-h-[44px] px-2.5 rounded-md font-medium underline inline-flex items-center gap-1 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            {s.retry}
          </button>
        </div>
      ) : null}

      {!value && focused && !loading && candidates.length === 0 && query.trim().length >= 2 && !error ? (
        <div
          role="status"
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
            color: 'var(--ink)',
          }}
          className="text-[13px] border rounded-lg px-3 py-2 flex items-center justify-between gap-2"
        >
          <span style={{ color: 'var(--muted)' }}>
            {searchedAddress ? `${s.noMatchPrefix} "${query}".` : s.typeToSearch}
          </span>
          {!searchedAddress && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void runExplicitSearch(query)}
              style={{ color: 'var(--blue)' }}
              className="font-semibold hover:underline shrink-0 min-h-[36px] px-1"
            >
              {p.searchAddressAction}
            </button>
          )}
        </div>
      ) : null}

      {showDropdown ? (
        <div
          style={{
            backgroundColor: 'var(--surface)',
            borderColor: 'var(--divider)',
          }}
          className="border rounded-lg overflow-hidden shadow-sm"
        >
          <div
            id={listboxId}
            role="listbox"
            aria-label={`${label} suggestions`}
            className="max-h-60 overflow-y-auto divide-y"
            style={{ borderColor: 'var(--divider)' }}
          >
            {candidates.map((cand, idx) => {
              const active = idx === activeIndex;
              const friendlyTag = getFriendlyCandidateTag(cand, s);
              return (
                <button
                  key={cand.id}
                  id={`${listboxId}-opt-${idx}`}
                  role="option"
                  aria-selected={active}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handlePick(cand)}
                  onMouseEnter={() => setActiveIndex(idx)}
                  style={{
                    backgroundColor: active ? 'var(--info-bg)' : 'var(--surface)',
                    borderColor: 'var(--divider)',
                  }}
                  className="w-full min-h-[48px] text-left px-3.5 py-2.5 transition-colors flex items-center justify-between gap-3"
                >
                  <span style={{ color: 'var(--ink)' }} className="text-sm font-medium truncate">
                    {cand.name}
                  </span>
                  <span
                    style={{ color: 'var(--muted)' }}
                    className="text-xs shrink-0"
                  >
                    {friendlyTag}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
