import { LocateFixed, MapPin, RotateCcw, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { LocationCandidate } from '../../shared/types.ts';

interface LocationSearchInputProps {
  label: string;
  placeholder: string;
  value: LocationCandidate | null;
  onSelect: (loc: LocationCandidate | null) => void;
  onUseMyLocation?: () => void;
  locating?: boolean;
  locationActionLabel?: string;
}

export function LocationSearchInput({
  label,
  placeholder,
  value,
  onSelect,
  onUseMyLocation,
  locating = false,
  locationActionLabel = 'Near me',
}: LocationSearchInputProps) {
  const inputId = useId();
  const listboxId = useId();
  const [query, setQuery] = useState(value?.name || '');
  const [candidates, setCandidates] = useState<LocationCandidate[]>([]);
  const [sourceUsed, setSourceUsed] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const userEditingRef = useRef(false);

  useEffect(() => {
    if (userEditingRef.current) {
      userEditingRef.current = false;
      return;
    }
    setQuery(value?.name || '');
    setCandidates([]);
    setSearchedOnce(false);
    setError(null);
    setActiveIndex(-1);
  }, [value]);

  async function runSearch(searchTerm: string) {
    const q = searchTerm.trim();
    if (!q) return;
    setLoading(true);
    setError(null);
    setSearchedOnce(true);
    setActiveIndex(-1);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
      const data = (await res.json()) as {
        candidates?: LocationCandidate[];
        sourceUsed?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Search failed');
        setCandidates([]);
      } else {
        const list = data.candidates || [];
        setCandidates(list);
        setSourceUsed(data.sourceUsed || null);
        if (list.length > 0) {
          setActiveIndex(0);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Network error');
      setCandidates([]);
    } finally {
      setLoading(false);
    }
  }

  function handlePick(cand: LocationCandidate) {
    onSelect(cand);
    setQuery(cand.name);
    setCandidates([]);
    setActiveIndex(-1);
  }

  const activeValueText = value ? value.name : query;
  const showDropdown = !value && candidates.length > 0;
  const activeOptionId =
    showDropdown && activeIndex >= 0 && activeIndex < candidates.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <div className="space-y-2">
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
            className="min-h-[36px] px-2 text-[13px] font-medium hover:underline inline-flex items-center gap-1.5 rounded-md disabled:opacity-50"
          >
            <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{locating ? 'Locating...' : locationActionLabel}</span>
          </button>
        ) : null}
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <input
            id={inputId}
            type="text"
            role="combobox"
            aria-expanded={showDropdown}
            aria-controls={showDropdown ? listboxId : undefined}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            value={activeValueText}
            onChange={(e) => {
              if (value) {
                userEditingRef.current = true;
                onSelect(null);
              }
              setQuery(e.target.value);
              setSearchedOnce(false);
              setError(null);
              setActiveIndex(-1);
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
                  setCandidates([]);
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
                runSearch(activeValueText);
              }
            }}
            placeholder={placeholder}
            className="cw-input w-full min-h-[44px] pl-3.5 pr-11 text-[15px]"
          />
          {(value || query) && (
            <button
              type="button"
              aria-label={`Clear ${label}`}
              onClick={() => {
                userEditingRef.current = false;
                onSelect(null);
                setQuery('');
                setCandidates([]);
                setSearchedOnce(false);
                setError(null);
                setActiveIndex(-1);
              }}
              style={{ color: 'var(--muted)' }}
              className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-md hover:opacity-80"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => runSearch(activeValueText)}
          disabled={loading || !activeValueText.trim()}
          className="cw-btn-secondary min-h-[44px] px-3.5 text-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
          <span>{loading ? 'Searching' : 'Find'}</span>
        </button>
      </div>

      {loading && (
        <div
          aria-live="polite"
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
            color: 'var(--muted)',
          }}
          className="border rounded-lg px-3 py-2.5 text-[13px] animate-pulse"
        >
          Searching verified Chennai stops and places...
        </div>
      )}

      {value ? (
        <div
          style={{
            backgroundColor: 'var(--info-bg)',
            borderColor: 'var(--info-border)',
            color: 'var(--ink)',
          }}
          className="text-[13px] border rounded-lg px-3 py-2 flex items-center gap-2"
        >
          <MapPin style={{ color: 'var(--info)' }} className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">
            <strong className="font-semibold">{value.name}</strong> · {value.source} ·{' '}
            <span className="font-mono tabular-nums">
              {value.lat.toFixed(4)}, {value.lon.toFixed(4)}
            </span>
          </span>
        </div>
      ) : null}

      {!value && !loading && !searchedOnce && query.trim().length > 0 && candidates.length === 0 && !error ? (
        <p style={{ color: 'var(--muted)' }} className="text-[13px]">
          Press <kbd className="font-mono font-semibold">Enter</kbd> or select <strong>Find</strong>, then choose a verified Chennai stop or place.
        </p>
      ) : null}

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
            onClick={() => runSearch(activeValueText)}
            className="min-h-[36px] px-2.5 rounded-md font-medium underline inline-flex items-center gap-1 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : null}

      {!value && searchedOnce && !loading && candidates.length === 0 && !error ? (
        <div
          role="status"
          style={{
            backgroundColor: 'var(--warn-bg)',
            borderColor: 'var(--warn-border)',
            color: 'var(--warn)',
          }}
          className="text-[13px] border rounded-lg px-3 py-2"
        >
          No verified Chennai stops or places matched "{query}". Try a stop name such as Guindy, Adyar, or Anna Nagar.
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
            style={{
              backgroundColor: 'var(--surface-subtle)',
              borderColor: 'var(--divider)',
              color: 'var(--muted)',
            }}
            className="px-3 py-2 border-b text-[13px] flex justify-between gap-2"
          >
            <span>
              Select location ({candidates.length} match{candidates.length > 1 ? 'es' : ''})
            </span>
            {sourceUsed ? <span className="font-mono">{sourceUsed}</span> : null}
          </div>
          <div
            id={listboxId}
            role="listbox"
            aria-label={`${label} suggestions`}
            className="max-h-60 overflow-y-auto divide-y"
            style={{ borderColor: 'var(--divider)' }}
          >
            {candidates.map((cand, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={cand.id}
                  id={`${listboxId}-opt-${idx}`}
                  role="option"
                  aria-selected={active}
                  type="button"
                  onClick={() => handlePick(cand)}
                  onMouseEnter={() => setActiveIndex(idx)}
                  style={{
                    backgroundColor: active ? 'var(--info-bg)' : 'var(--surface)',
                    borderColor: 'var(--divider)',
                  }}
                  className="w-full min-h-[48px] text-left px-3.5 py-2.5 transition-colors flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div style={{ color: 'var(--ink)' }} className="text-sm font-semibold truncate">
                      {cand.name}
                    </div>
                    <div style={{ color: 'var(--muted)' }} className="text-[13px] truncate">
                      {cand.subtitle || cand.source}
                    </div>
                  </div>
                  <span
                    style={{ color: 'var(--muted)' }}
                    className="text-[13px] font-mono tabular-nums shrink-0"
                  >
                    {cand.lat.toFixed(3)}, {cand.lon.toFixed(3)}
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
