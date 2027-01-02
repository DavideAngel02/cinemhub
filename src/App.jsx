import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Clapperboard,
  Download,
  Heart,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  Snowflake,
  Sparkles,
  X,
} from 'lucide-react';
import FilmCard from './components/FilmCard';
import {
  BottomSnowDrift,
  SnowfallOverlay,
  StickyBarSnowCap,
} from './components/ChristmasSnow';
import { getCinemaStyle, ZONES } from './cinemaTheme';

function getRomeTodayAndTime() {
  const now = new Date();
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const time = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'Europe/Rome',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  return { date, time };
}

function addDaysISO(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function formatDynamicDateMeta(isoDate, romeToday, fallbackShortLabel) {
  const romeTomorrow = addDaysISO(romeToday, 1);
  let shortLabel = fallbackShortLabel;
  if (!shortLabel) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const wd = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', weekday: 'short' }).format(dt);
    const mo = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', month: 'short' }).format(dt);
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/\.$/, '');
    shortLabel = `${cap(wd)} ${d} ${cap(mo)}`;
  }

  let label = shortLabel;
  if (isoDate === romeToday) label = 'Oggi';
  else if (isoDate === romeTomorrow) label = 'Domani';

  return { date: isoDate, label, shortLabel };
}

function formatUpdatedAt(iso) {
  if (!iso) return '';
  try {
    const dt = new Date(iso);
    return new Intl.DateTimeFormat('it-IT', {
      timeZone: 'Europe/Rome',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(dt);
  } catch {
    return '';
  }
}

function getInitialZoneState() {
  try {
    const params = new URLSearchParams(window.location.search);
    const zParam = (params.get('zona') || '').trim().toLowerCase();
    let fromUrl = null;
    if (zParam === 'aquila' || zParam === 'laquila') fromUrl = 'aquila';
    else if (zParam === 'costa' || zParam === 'pescara' || zParam === 'chieti') fromUrl = 'costa';
    else if (zParam === 'all' || zParam === 'tutti') fromUrl = 'all';

    if (fromUrl) {
      localStorage.setItem('cinemhub_zone', fromUrl);
      const enableBar = fromUrl !== 'costa';
      localStorage.setItem('cinemhub_zone_bar', enableBar ? '1' : '0');
      params.delete('zona');
      const cleanQuery = params.toString();
      const nextUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      return { zone: fromUrl, showBar: enableBar };
    }

    const saved = localStorage.getItem('cinemhub_zone');
    const savedBar = localStorage.getItem('cinemhub_zone_bar') === '1';
    if (saved === 'aquila' || saved === 'costa' || saved === 'all') {
      return { zone: saved, showBar: saved !== 'costa' || savedBar };
    }
  } catch {
    // ignore
  }
  return { zone: 'costa', showBar: false };
}

function filmPlaysInCinemaOnDate(film, date, selectedCinema, allowedCinemaIds) {
  const daySlots = film.showtimesByDate?.[date] || {};
  if (selectedCinema === 'all') {
    if (Array.isArray(allowedCinemaIds)) {
      return allowedCinemaIds.some((cid) => (daySlots[cid]?.length || 0) > 0);
    }
    return Object.values(daySlots).some((arr) => arr?.length > 0);
  }
  if (Array.isArray(allowedCinemaIds) && !allowedCinemaIds.includes(selectedCinema)) {
    return false;
  }
  return (daySlots[selectedCinema]?.length || 0) > 0;
}

function getCinemaWeekStartISO(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const daysSinceThursday = (dt.getUTCDay() + 7 - 4) % 7;
  return addDaysISO(isoDate, -daysSinceThursday);
}

function isFilmNewThisWeek(film, romeToday) {
  if (!film || !romeToday) return false;
  const refDate = film.releaseDate || film.firstSeenDate;
  if (!refDate) return false;
  return refDate >= getCinemaWeekStartISO(romeToday);
}

export default function App() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [initialZoneState] = useState(() => getInitialZoneState());
  const [selectedZone, setSelectedZone] = useState(initialZoneState.zone);
  const [showZoneBar, setShowZoneBar] = useState(initialZoneState.showBar);
  const [selectedCinema, setSelectedCinema] = useState('all');
  const [onlyEvents, setOnlyEvents] = useState(false);
  const [selectedFilmId, setSelectedFilmId] = useState(null);
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'watchlist'
  const [watchlistIds, setWatchlistIds] = useState(() => {
    try {
      const raw = localStorage.getItem('cinemhub_watchlist');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  function toggleWatchlist(filmId) {
    setWatchlistIds((prev) => {
      const next = prev.includes(filmId) ? prev.filter((id) => id !== filmId) : [...prev, filmId];
      try {
        localStorage.setItem('cinemhub_watchlist', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  const [installPrompt, setInstallPrompt] = useState(null);
  const [snowEnabled, setSnowEnabled] = useState(() => {
    try {
      return localStorage.getItem('cinemhub_snow') !== 'off';
    } catch {
      return true;
    }
  });

  function toggleSnow() {
    setSnowEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('cinemhub_snow', next ? 'on' : 'off');
      } catch {
        // ignore
      }
      return next;
    });
  }

  const [{ date: romeToday, time: romeTime }, setRomeClock] = useState(() =>
    getRomeTodayAndTime()
  );

  // Calcola dinamicamente i giorni disponibili e le etichette Oggi/Domani rispetto all'orologio reale
  const activeDates = useMemo(() => {
    if (!data?.dates?.length) return [];
    const upcoming = data.dates.filter((d) => d.date >= romeToday);
    const base = upcoming.length > 0 ? upcoming : data.dates;
    return base.map((d) => formatDynamicDateMeta(d.date, romeToday, d.shortLabel));
  }, [data, romeToday]);

  async function loadSchedule() {
    setLoading(true);
    setError('');
    try {
      const clockNow = getRomeTodayAndTime();
      setRomeClock(clockNow);
      const res = await fetch(`./programmazione.json?v=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`Errore HTTP ${res.status}`);
      const json = await res.json();
      setData(json);
      if (json.dates?.length) {
        const upcoming = json.dates.filter((d) => d.date >= clockNow.date);
        const list = upcoming.length > 0 ? upcoming : json.dates;
        const todayMatch = list.find((d) => d.date === clockNow.date);
        setSelectedDate((prev) => {
          if (prev === 'all') return 'all';
          if (prev && list.some((d) => d.date === prev)) return prev;
          return (todayMatch || list[0]).date;
        });
      }
    } catch (err) {
      setError(err.message || 'Impossibile caricare la programmazione.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSchedule();
  }, []);

  // Aggiorna l'orologio e ricarica se cambia il giorno o se la PWA torna in primo piano con dati vecchi
  useEffect(() => {
    function syncOnResume() {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      const clockNow = getRomeTodayAndTime();
      const dayChanged = clockNow.date !== romeToday;
      setRomeClock(clockNow);

      const generatedAtMs = data?.generatedAt ? new Date(data.generatedAt).getTime() : 0;
      const isStale = !generatedAtMs || Date.now() - generatedAtMs > 2 * 60 * 60 * 1000;
      if (dayChanged || isStale) {
        loadSchedule();
      }
    }

    const timer = setInterval(() => {
      const clockNow = getRomeTodayAndTime();
      if (clockNow.date !== romeToday) {
        setRomeClock(clockNow);
        loadSchedule();
      } else {
        setRomeClock(clockNow);
      }
    }, 60 * 1000);

    document.addEventListener('visibilitychange', syncOnResume);
    window.addEventListener('focus', syncOnResume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', syncOnResume);
      window.removeEventListener('focus', syncOnResume);
    };
  }, [romeToday, data?.generatedAt]);

  useEffect(() => {
    function handleBeforeInstall(e) {
      e.preventDefault();
      setInstallPrompt(e);
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  async function handleInstallClick() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }

  function handleSelectZone(zoneId) {
    setSelectedZone(zoneId);
    setSelectedCinema('all');
    try {
      localStorage.setItem('cinemhub_zone', zoneId);
    } catch {
      // ignore
    }
  }

  const cinemaOrder = useMemo(
    () =>
      data?.cinemas?.length
        ? data.cinemas.map((c) => c.id)
        : ['arca', 'uci-megalo', 'the-space', 'movieplex-aquila'],
    [data]
  );

  const visibleZoneCinemas = useMemo(() => {
    const zoneDef = ZONES.find((z) => z.id === selectedZone);
    if (!zoneDef?.cinemaIds) return cinemaOrder;
    return cinemaOrder.filter((cid) => zoneDef.cinemaIds.includes(cid));
  }, [cinemaOrder, selectedZone]);

  const watchlistSet = useMemo(() => new Set(watchlistIds), [watchlistIds]);

  const activeWatchlistCount = useMemo(() => {
    if (!data?.films) return watchlistIds.length;
    return data.films.filter(
      (f) =>
        watchlistSet.has(f.id) &&
        activeDates.some((d) => filmPlaysInCinemaOnDate(f, d.date, 'all', visibleZoneCinemas))
    ).length;
  }, [data, activeDates, watchlistSet, watchlistIds.length, visibleZoneCinemas]);

  const selectedFilm = useMemo(
    () =>
      selectedFilmId && data?.films
        ? data.films.find((f) => f.id === selectedFilmId) || null
        : null,
    [data, selectedFilmId]
  );

  // Quick matches when typing in search (across all upcoming days & selected cinema)
  const searchQuickMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !data?.films || selectedFilm) return [];
    return data.films
      .filter((film) => {
        if (activeTab === 'watchlist' && !watchlistSet.has(film.id)) return false;
        const playsAnyDay = activeDates.some((d) =>
          filmPlaysInCinemaOnDate(film, d.date, selectedCinema, visibleZoneCinemas)
        );
        if (!playsAnyDay) return false;
        const titleMatch = film.title.toLowerCase().includes(q);
        const genreMatch = (film.genres || []).some((g) => g.toLowerCase().includes(q));
        const eventMatch = (film.events || []).some((e) =>
          `${e.badge} ${e.validity || ''} ${e.description || ''}`.toLowerCase().includes(q)
        );
        return titleMatch || genreMatch || eventMatch;
      })
      .slice(0, 5);
  }, [
    data,
    activeDates,
    selectedCinema,
    visibleZoneCinemas,
    searchQuery,
    selectedFilm,
    activeTab,
    watchlistSet,
  ]);

  function handleSelectFilm(filmId) {
    setSelectedFilmId((prev) => {
      const next = prev === filmId ? null : filmId;
      if (next) setSearchQuery('');
      return next;
    });
  }

  // Count events available for the current day (or all days) & cinema filter
  const eventCountForView = useMemo(() => {
    if (!data?.films || !selectedDate) return 0;
    const effectiveAllDays =
      Boolean(selectedFilm) || activeTab === 'watchlist' || selectedDate === 'all';
    return data.films.filter((film) => {
      if (selectedFilm && film.id !== selectedFilm.id) return false;
      if (activeTab === 'watchlist' && !watchlistSet.has(film.id)) return false;
      const plays = effectiveAllDays
        ? activeDates.some((d) =>
            filmPlaysInCinemaOnDate(film, d.date, selectedCinema, visibleZoneCinemas)
          )
        : filmPlaysInCinemaOnDate(film, selectedDate, selectedCinema, visibleZoneCinemas);
      if (!plays) return false;
      return (film.events || []).some((ev) => {
        if (selectedCinema === 'all') {
          if (!visibleZoneCinemas.includes(ev.cinemaId)) return false;
        } else if (ev.cinemaId !== selectedCinema) {
          return false;
        }
        if (!effectiveAllDays && ev.dates?.length && !ev.dates.includes(selectedDate)) return false;
        return true;
      });
    }).length;
  }, [
    data,
    activeDates,
    selectedDate,
    selectedCinema,
    visibleZoneCinemas,
    selectedFilm,
    activeTab,
    watchlistSet,
  ]);

  const filteredFilms = useMemo(() => {
    if (!data?.films || !selectedDate) return [];
    if (selectedFilm) return [selectedFilm];

    const isWatchlistTab = activeTab === 'watchlist';
    const effectiveAllDays = isWatchlistTab || selectedDate === 'all';
    const q = searchQuery.trim().toLowerCase();

    const matching = data.films.filter((film) => {
      if (isWatchlistTab && !watchlistSet.has(film.id)) return false;

      const plays = effectiveAllDays
        ? activeDates.some((d) =>
            filmPlaysInCinemaOnDate(film, d.date, selectedCinema, visibleZoneCinemas)
          )
        : filmPlaysInCinemaOnDate(film, selectedDate, selectedCinema, visibleZoneCinemas);
      if (!plays) return false;

      if (onlyEvents) {
        const hasMatchingEvent = (film.events || []).some((ev) => {
          if (selectedCinema === 'all') {
            if (!visibleZoneCinemas.includes(ev.cinemaId)) return false;
          } else if (ev.cinemaId !== selectedCinema) {
            return false;
          }
          if (!effectiveAllDays && ev.dates?.length && !ev.dates.includes(selectedDate)) {
            return false;
          }
          return true;
        });
        if (!hasMatchingEvent) return false;
      }

      if (q) {
        const titleMatch = film.title.toLowerCase().includes(q);
        const genreMatch = (film.genres || []).some((g) => g.toLowerCase().includes(q));
        const eventMatch = (film.events || []).some((e) =>
          `${e.badge} ${e.validity || ''} ${e.description || ''}`.toLowerCase().includes(q)
        );
        if (!titleMatch && !genreMatch && !eventMatch) return false;
      }

      return true;
    });

    // Sort priority: 1) Preferiti / Da tener d'occhio, 2) Novità della settimana, 3) Altri
    return [...matching].sort((a, b) => {
      const aFav = watchlistSet.has(a.id) ? 1 : 0;
      const bFav = watchlistSet.has(b.id) ? 1 : 0;
      if (bFav !== aFav) return bFav - aFav;

      const aNew = isFilmNewThisWeek(a, romeToday) ? 1 : 0;
      const bNew = isFilmNewThisWeek(b, romeToday) ? 1 : 0;
      return bNew - aNew;
    });
  }, [
    data,
    activeDates,
    selectedDate,
    selectedCinema,
    visibleZoneCinemas,
    onlyEvents,
    searchQuery,
    selectedFilm,
    activeTab,
    watchlistSet,
    romeToday,
  ]);

  const selectedDateMeta = useMemo(
    () => (selectedDate === 'all' ? null : activeDates.find((d) => d.date === selectedDate)),
    [activeDates, selectedDate]
  );

  const hasActiveFilters =
    Boolean(selectedFilm) || searchQuery.trim() !== '' || selectedCinema !== 'all' || onlyEvents;

  function resetFilters() {
    setSelectedFilmId(null);
    setSearchQuery('');
    setSelectedCinema('all');
    setOnlyEvents(false);
  }

  return (
    <div className="min-h-dvh bg-[#090b10] pb-12 text-slate-100">
      {snowEnabled && <SnowfallOverlay />}
      {snowEnabled && <BottomSnowDrift />}

      <div className="pointer-events-none fixed inset-x-0 top-0 h-64 bg-gradient-to-b from-sky-500/[0.08] via-blue-600/[0.04] to-transparent" />

      {/* Top Header */}
      <header className="relative z-20 mx-auto flex max-w-3xl items-center justify-between px-4 pt-4 pb-2">
        <div className="flex items-center gap-2.5">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-gradient-to-br from-[#1b2133] to-[#0e111a] shadow-inner">
            <Clapperboard className="h-5 w-5 text-white" />
            {snowEnabled && (
              <span
                aria-hidden="true"
                className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500/90 text-[9px] shadow"
              >
                🎄
              </span>
            )}
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-white">CinemHub</h1>
            {data?.generatedAt && (
              <p className="text-[11px] text-slate-400">
                Aggiornato: {formatUpdatedAt(data.generatedAt)}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {installPrompt && (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-400/40 bg-blue-500/20 px-3 py-2 text-xs font-semibold text-blue-200 transition hover:bg-blue-500/30"
            >
              <Download className="h-3.5 w-3.5" />
              Installa
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowZoneBar((prev) => {
                const next = !prev;
                try {
                  localStorage.setItem('cinemhub_zone_bar', next ? '1' : '0');
                } catch {
                  // ignore
                }
                if (!next && selectedZone !== 'costa') {
                  handleSelectZone('costa');
                }
                return next;
              });
            }}
            aria-label="Scegli zona cinema (PE/CH o L'Aquila)"
            title="Scegli zona cinema (PE/CH o L'Aquila)"
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              showZoneBar || selectedZone !== 'costa'
                ? 'border-red-400/40 bg-red-500/15 text-red-200 hover:bg-red-500/25'
                : 'border-white/10 bg-white/[0.04] text-slate-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            <MapPin className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={toggleSnow}
            aria-label={snowEnabled ? 'Disattiva neve natalizia' : 'Attiva neve natalizia'}
            title={snowEnabled ? 'Disattiva neve natalizia' : 'Attiva neve natalizia'}
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              snowEnabled
                ? 'border-sky-400/40 bg-sky-400/15 text-sky-200 hover:bg-sky-400/25'
                : 'border-white/10 bg-white/[0.04] text-slate-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Snowflake className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={loadSchedule}
            aria-label="Ricarica programmazione"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {/* Compact Zone Bar (visible when unlocked via ?zona=tutti or MapPin toggle) */}
      {(showZoneBar || selectedZone !== 'costa') && (
        <div className="relative z-20 mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 pb-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
            <MapPin className="h-3 w-3 text-slate-500" />
            Zona cinema:
          </span>
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#131724] p-0.5">
            {ZONES.map((z) => {
              const active = selectedZone === z.id;
              return (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => handleSelectZone(z.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                    active ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {z.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Sticky Search & Filter Bar */}
      <div className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#090b10]/90 backdrop-blur-xl">
        <div className="mx-auto max-w-3xl space-y-2.5 px-4 pt-3 pb-3">
          {/* Segmented Tabs: Programmazione vs Da tener d'occhio */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#131724] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                activeTab === 'all'
                  ? 'bg-white text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Clapperboard className="h-3.5 w-3.5" />
              <span>Programmazione</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedFilmId(null);
                setActiveTab('watchlist');
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                activeTab === 'watchlist'
                  ? 'bg-rose-500 text-white shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Heart
                className={`h-3.5 w-3.5 ${
                  activeTab === 'watchlist' ? 'fill-white text-white' : 'text-rose-400'
                }`}
              />
              <span>Da tener d&apos;occhio</span>
              {activeWatchlistCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                    activeTab === 'watchlist'
                      ? 'bg-black/25 text-white'
                      : 'bg-rose-500/20 text-rose-300'
                  }`}
                >
                  {activeWatchlistCount}
                </span>
              )}
            </button>
          </div>

          {/* Quick Title Search (type="text" avoids duplicate native browser clear button on mobile) */}
          <div className="relative">
            {snowEnabled && <StickyBarSnowCap />}
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (selectedFilmId) setSelectedFilmId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchQuickMatches.length > 0) {
                  e.preventDefault();
                  handleSelectFilm(searchQuickMatches[0].id);
                }
              }}
              placeholder="Cerca film (es. Werwulf), genere o evento..."
              className="h-11 w-full rounded-xl border border-white/10 bg-[#131724] pr-10 pl-10 text-sm text-white placeholder:text-slate-500 focus:border-blue-400/60 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Cancella ricerca"
                className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Quick-Select Film Chips when searching or Active Selected Film Banner */}
          {selectedFilm ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                  Filtro film • tutti i giorni
                </div>
                <div className="truncate text-sm font-bold text-white">{selectedFilm.title}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedFilmId(null)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-black/30 px-2.5 py-1.5 text-xs font-semibold text-slate-100 transition hover:bg-white/15"
              >
                <X className="h-3.5 w-3.5" />
                Tutti i film
              </button>
            </div>
          ) : (
            searchQuickMatches.length > 0 && (
              <div className="no-scrollbar -mx-4 flex items-center gap-1.5 overflow-x-auto px-4">
                <span className="shrink-0 text-[11px] font-medium text-slate-400">
                  Orari tutti i giorni:
                </span>
                {searchQuickMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectFilm(m.id)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/25"
                  >
                    <span className="max-w-[180px] truncate">{m.title}</span>
                  </button>
                ))}
              </div>
            )
          )}

          {/* Day Selector: "Tutti i giorni" first, then Oggi, Domani, ... */}
          {activeDates.length > 0 && (
            <div className="no-scrollbar -mx-4 flex items-center gap-1.5 overflow-x-auto px-4">
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'watchlist') setActiveTab('all');
                  setSelectedDate('all');
                }}
                className={`shrink-0 rounded-xl border px-3 py-1.5 text-left transition ${
                  selectedFilm || activeTab === 'watchlist' || selectedDate === 'all'
                    ? 'border-white/80 bg-white text-slate-950 shadow-sm'
                    : 'border-white/10 bg-[#131724] text-slate-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <div className="text-xs font-bold leading-tight">Tutti i giorni</div>
                <div
                  className={`text-[10px] leading-tight ${
                    selectedFilm || activeTab === 'watchlist' || selectedDate === 'all'
                      ? 'text-slate-600'
                      : 'text-slate-500'
                  }`}
                >
                  Prossimi {activeDates.length} gg
                </div>
              </button>

              {activeDates.map((d) => {
                const active = !selectedFilm && activeTab !== 'watchlist' && d.date === selectedDate;
                const isTodayOrTomorrow = d.label === 'Oggi' || d.label === 'Domani';
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => {
                      setSelectedFilmId(null);
                      setActiveTab('all');
                      setSelectedDate(d.date);
                    }}
                    className={`shrink-0 rounded-xl border px-3 py-1.5 text-left transition ${
                      active
                        ? 'border-white/80 bg-white text-slate-950 shadow-sm'
                        : 'border-white/10 bg-[#131724] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-bold leading-tight">{d.label}</div>
                    {isTodayOrTomorrow && (
                      <div
                        className={`text-[10px] leading-tight ${
                          active ? 'text-slate-600' : 'text-slate-500'
                        }`}
                      >
                        {d.shortLabel}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Cinema Filter Pills + Events Toggle */}
          <div className="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 pt-0.5">
            {visibleZoneCinemas.length > 1 && (
              <button
                type="button"
                onClick={() => setSelectedCinema('all')}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  selectedCinema === 'all'
                    ? 'border-white/50 bg-white/15 text-white'
                    : 'border-white/10 bg-[#131724] text-slate-400 hover:text-slate-200'
                }`}
              >
                Tutti i cinema
              </button>
            )}

            {visibleZoneCinemas.map((cid) => {
              const st = getCinemaStyle(cid);
              const active = selectedCinema === cid;
              return (
                <button
                  key={cid}
                  type="button"
                  onClick={() => setSelectedCinema(active ? 'all' : cid)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? st.filterActiveClass
                      : 'border-white/10 bg-[#131724] text-slate-300 hover:border-white/25'
                  }`}
                >
                  <span className={`h-2.5 w-2.5 rounded-full ${st.dotClass}`} />
                  <span>{st.shortLabel}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setOnlyEvents((v) => !v)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                onlyEvents
                  ? 'border-amber-400 bg-amber-400/20 text-amber-200 shadow-[0_0_16px_-4px_rgba(251,191,36,0.5)]'
                  : 'border-white/10 bg-[#131724] text-slate-300 hover:border-amber-400/40'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              <span>Solo Eventi/Promo</span>
              {eventCountForView > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                    onlyEvents ? 'bg-amber-300 text-slate-950' : 'bg-white/10 text-amber-200'
                  }`}
                >
                  {eventCountForView}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="relative z-10 mx-auto max-w-3xl px-4 pt-4">
        {loading && !data ? (
          <div className="space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-44 animate-pulse rounded-2xl border border-white/10 bg-[#12151f]"
              />
            ))}
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center">
            <p className="text-sm font-semibold text-red-200">{error}</p>
            <button
              type="button"
              onClick={loadSchedule}
              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-red-500/20 px-4 py-2 text-xs font-semibold text-red-100 hover:bg-red-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Riprova
            </button>
          </div>
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
              <div className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-slate-500" />
                <span>
                  {selectedFilm ? (
                    <>
                      Orari di{' '}
                      <strong className="font-semibold text-slate-200">{selectedFilm.title}</strong>{' '}
                      • Tutti i prossimi {activeDates.length || ''} giorni
                    </>
                  ) : activeTab === 'watchlist' ? (
                    <>
                      <strong className="font-semibold text-rose-300">
                        {filteredFilms.length}
                      </strong>{' '}
                      {filteredFilms.length === 1 ? 'film tenuto' : 'film tenuti'} d&apos;occhio •
                      Tutti i prossimi {activeDates.length || ''} giorni
                    </>
                  ) : (
                    <>
                      <strong className="font-semibold text-slate-200">
                        {filteredFilms.length}
                      </strong>{' '}
                      film{' '}
                      {selectedDate === 'all'
                        ? `• Tutti i prossimi ${activeDates.length || ''} giorni`
                        : selectedDateMeta
                          ? `• ${
                              selectedDateMeta.label === 'Oggi' ||
                              selectedDateMeta.label === 'Domani'
                                ? `${selectedDateMeta.label} (${selectedDateMeta.shortLabel})`
                                : selectedDateMeta.shortLabel
                            }`
                          : ''}
                    </>
                  )}
                </span>
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 font-medium text-blue-300 hover:text-blue-200"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset filtri
                </button>
              )}
            </div>

            {filteredFilms.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#12151f] px-5 py-10 text-center">
                {activeTab === 'watchlist' && activeWatchlistCount === 0 ? (
                  <>
                    <Heart className="mx-auto mb-2.5 h-7 w-7 text-rose-400/80" />
                    <p className="text-sm font-semibold text-slate-200">
                      Nessun film da tener d&apos;occhio salvato.
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Tocca l&apos;icona cuore su qualsiasi film per seguirlo qui e portarlo sempre
                      in cima tra i giorni.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('all')}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15"
                    >
                      Sfoglia la programmazione
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-semibold text-slate-200">
                      Nessuno spettacolo trovato con questi filtri.
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Prova a cambiare giorno, cinema o disattivare &quot;Solo Eventi/Promo&quot;.
                    </p>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Mostra tutti i film
                      </button>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-3.5">
                {filteredFilms.map((film) => (
                  <FilmCard
                    key={film.id}
                    film={film}
                    allDates={activeDates}
                    selectedDate={selectedDate}
                    selectedCinema={selectedCinema}
                    cinemaOrder={visibleZoneCinemas}
                    isFocusedFilm={
                      activeTab === 'watchlist' ||
                      Boolean(selectedFilm && film.id === selectedFilm.id)
                    }
                    isSingleFilmSelected={Boolean(selectedFilm && film.id === selectedFilm.id)}
                    isNew={isFilmNewThisWeek(film, romeToday)}
                    isWatched={watchlistSet.has(film.id)}
                    onToggleWatch={() => toggleWatchlist(film.id)}
                    isToday={selectedDate === romeToday}
                    romeToday={romeToday}
                    currentRomeTime={romeTime}
                    onSelectDate={(dateStr) => setSelectedDate(dateStr)}
                    onSelectFilm={handleSelectFilm}
                    onResetCinema={() => setSelectedCinema('all')}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
