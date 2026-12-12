import { useState } from 'react';
import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Film,
  Sparkles,
} from 'lucide-react';
import { getCinemaStyle } from '../cinemaTheme';

function formatDuration(minutes) {
  if (!minutes) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function isPastToday(time, isToday, currentRomeTime) {
  if (!isToday || !currentRomeTime) return false;
  return time < currentRomeTime;
}

function isEventActiveOnDate(ev, dateStr) {
  if (!dateStr || dateStr === 'all') return true;
  if (!Array.isArray(ev.dates) || ev.dates.length === 0) return true;
  return ev.dates.includes(dateStr);
}

export default function FilmCard({
  film,
  allDates,
  selectedDate,
  selectedCinema,
  cinemaOrder,
  isToday,
  currentRomeTime,
  onSelectDate,
}) {
  const [imgError, setImgError] = useState(false);
  const [showSynopsis, setShowSynopsis] = useState(false);

  const isAllDays = selectedDate === 'all';

  // Available days when in "Tutti i giorni" mode
  const availableDays = isAllDays
    ? (allDates || []).filter((d) => {
        const daySlots = film.showtimesByDate?.[d.date] || {};
        return cinemaOrder.some((cid) => {
          if (selectedCinema !== 'all' && cid !== selectedCinema) return false;
          return Array.isArray(daySlots[cid]) && daySlots[cid].length > 0;
        });
      })
    : [];

  // Showtimes for specific day mode
  const dayShowtimes = !isAllDays ? film.showtimesByDate?.[selectedDate] || {} : {};
  const visibleCinemaIds = !isAllDays
    ? cinemaOrder.filter((cid) => {
        if (selectedCinema !== 'all' && cid !== selectedCinema) return false;
        return Array.isArray(dayShowtimes[cid]) && dayShowtimes[cid].length > 0;
      })
    : [];

  if (isAllDays && availableDays.length === 0) return null;
  if (!isAllDays && visibleCinemaIds.length === 0) return null;

  const visibleEvents = (film.events || []).filter(
    (ev) => selectedCinema === 'all' || ev.cinemaId === selectedCinema
  );
  const hasEvents = visibleEvents.length > 0;
  const durationLabel = formatDuration(film.durationMinutes);

  return (
    <article
      className={`group relative overflow-hidden rounded-2xl border bg-[#12151f]/95 transition-colors ${
        hasEvents
          ? 'border-amber-400/35 shadow-[0_0_24px_-12px_rgba(251,191,36,0.35)]'
          : 'border-white/10'
      }`}
    >
      {/* Special Event / Promo Mini-List (no truncation) */}
      {hasEvents && (
        <div className="border-b border-amber-400/20 bg-gradient-to-r from-amber-500/15 via-fuchsia-500/10 to-transparent px-3.5 py-2.5">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>Iniziative &amp; Promo</span>
          </div>

          <ul className="space-y-1.5">
            {visibleEvents.map((ev, idx) => {
              const st = getCinemaStyle(ev.cinemaId);
              const activeForSelectedDay = isEventActiveOnDate(ev, selectedDate);
              const validityText = ev.validity || ev.description;

              return (
                <li
                  key={`${ev.cinemaId}-${ev.badge}-${idx}`}
                  className={`rounded-xl border px-2.5 py-2 transition ${
                    activeForSelectedDay
                      ? 'border-amber-300/25 bg-black/35'
                      : 'border-white/10 bg-black/20 opacity-65'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${st.dotClass}`} />
                          <span className={st.textClass}>{st.shortLabel}</span>
                        </span>
                        <span className="rounded-md border border-amber-300/30 bg-amber-400/15 px-2 py-0.5 text-[11px] font-bold text-amber-200">
                          {ev.badge}
                        </span>
                        {!isAllDays && !activeForSelectedDay && (
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                            Altra data
                          </span>
                        )}
                      </div>
                      {validityText && (
                        <p className="text-xs leading-snug text-amber-50/90">{validityText}</p>
                      )}
                    </div>

                    {ev.url && (
                      <a
                        href={ev.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Dettagli ${ev.badge} su ${st.shortLabel}`}
                        className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-amber-200 hover:bg-white/15"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="p-3.5 sm:p-4">
        {/* Top Row: Poster + Metadata */}
        <div className="flex gap-3.5">
          <div className="relative h-[118px] w-[80px] shrink-0 overflow-hidden rounded-xl border border-white/10 bg-slate-900 sm:h-[136px] sm:w-[92px]">
            {film.poster && !imgError ? (
              <img
                src={film.poster}
                alt={`Locandina di ${film.title}`}
                loading="lazy"
                decoding="async"
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-slate-800/80 p-2 text-center text-slate-500">
                <Film className="h-6 w-6" />
                <span className="text-[10px] leading-tight">No locandina</span>
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col justify-between">
            <div>
              <h2 className="text-base font-bold leading-snug tracking-tight text-white sm:text-lg">
                {film.title}
              </h2>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                {durationLabel && (
                  <span className="inline-flex items-center gap-1 font-medium text-slate-300">
                    <Clock className="h-3.5 w-3.5 text-slate-400" />
                    {durationLabel}
                    <span className="text-slate-500">({film.durationMinutes}&apos;)</span>
                  </span>
                )}
              </div>

              {film.genres?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {film.genres.slice(0, 3).map((genre) => (
                    <span
                      key={genre}
                      className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-slate-300"
                    >
                      {genre}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {film.synopsis && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => setShowSynopsis((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-slate-200"
                >
                  {showSynopsis ? (
                    <>
                      Nascondi trama <ChevronUp className="h-3.5 w-3.5" />
                    </>
                  ) : (
                    <>
                      Leggi trama <ChevronDown className="h-3.5 w-3.5" />
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Expandable synopsis */}
        {showSynopsis && film.synopsis && (
          <p className="mt-3 rounded-xl border border-white/5 bg-black/25 px-3 py-2.5 text-xs leading-relaxed text-slate-300">
            {film.synopsis}
          </p>
        )}

        {/* Bottom section: either clickable Day Pills ("Tutti i giorni") or Showtimes by Cinema */}
        {isAllDays ? (
          <div className="mt-3.5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
              <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
              <span>Disponibile nei giorni (tocca per vedere gli orari)</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {availableDays.map((d) => {
                const daySlots = film.showtimesByDate?.[d.date] || {};
                const activeCinemasForDay = cinemaOrder.filter((cid) => {
                  if (selectedCinema !== 'all' && cid !== selectedCinema) return false;
                  return Array.isArray(daySlots[cid]) && daySlots[cid].length > 0;
                });
                const pillLabel =
                  d.label === 'Oggi' || d.label === 'Domani'
                    ? d.label
                    : d.shortLabel.replace(/\s+[A-Za-z]+$/, ''); // e.g. "Mer 16"

                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => onSelectDate(d.date)}
                    className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-white/15 bg-[#191e2c] px-2.5 py-1.5 text-xs font-semibold text-slate-100 transition hover:border-white/35 hover:bg-[#22283a] active:scale-[0.98]"
                  >
                    <span>{pillLabel}</span>
                    <span className="flex items-center gap-1">
                      {activeCinemasForDay.map((cid) => {
                        const st = getCinemaStyle(cid);
                        return (
                          <span
                            key={cid}
                            title={st.shortLabel}
                            className={`h-2 w-2 rounded-full ${st.dotClass}`}
                          />
                        );
                      })}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="mt-3.5 space-y-2">
            {visibleCinemaIds.map((cid) => {
              const st = getCinemaStyle(cid);
              const slots = dayShowtimes[cid] || [];

              return (
                <div
                  key={cid}
                  className={`rounded-xl border border-white/[0.07] border-l-[3px] ${st.rowBorderClass} ${st.rowBgClass} px-3 py-2.5`}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${st.dotClass}`} />
                      <span className={`text-xs font-bold tracking-wide ${st.textClass}`}>
                        {st.shortLabel}
                      </span>
                      <span className="text-[11px] text-slate-400">• {st.cityLabel}</span>
                    </div>
                    <span className="text-[11px] font-medium text-slate-500">
                      {slots.length} {slots.length === 1 ? 'spettacolo' : 'spettacoli'}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {slots.map((slot, i) => {
                      const past = isPastToday(slot.time, isToday, currentRomeTime);
                      const specialTags = [
                        slot.format && slot.format !== '2D' ? slot.format : null,
                        ...(slot.tags || []),
                      ].filter(Boolean);

                      return (
                        <a
                          key={`${slot.time}-${slot.format || '2D'}-${i}`}
                          href={slot.bookingUrl || '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={
                            past
                              ? 'Orario già trascorso — apri sito cinema'
                              : `Acquista o prenota alle ${slot.time}`
                          }
                          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-semibold tabular-nums transition ${st.timeBtnClass} ${
                            past ? 'opacity-45' : ''
                          }`}
                        >
                          <span>{slot.time}</span>
                          {specialTags.length > 0 && (
                            <span className="rounded bg-black/35 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white/90">
                              {specialTags.join(' · ')}
                            </span>
                          )}
                          {slot.price && !specialTags.length && (
                            <span className="text-[10px] font-normal text-white/60">
                              {slot.price.replace('Da ', '')}
                            </span>
                          )}
                          <ExternalLink className="h-3 w-3 opacity-45" />
                        </a>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </article>
  );
}
