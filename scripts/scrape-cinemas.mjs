import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';

const TIMEZONE = 'Europe/Rome';
const DAYS_WINDOW = 10; // Oggi + 9 giorni (copre sempre anche la nuova settimana cinematografica)

const CINEMAS = [
  {
    id: 'arca',
    name: 'Multiplex Arca',
    shortName: 'Arca',
    city: 'Spoltore',
    color: 'yellow',
    url: 'https://arca.multicinema.18tickets.it/',
  },
  {
    id: 'uci-megalo',
    name: 'UCI Cinemas Megalò',
    shortName: 'UCI Megalò',
    city: 'Chieti',
    color: 'blue',
    url: 'https://ucicinemas.it/cinema/uci-cinemas-megalo',
  },
  {
    id: 'the-space',
    name: 'The Space Cinema',
    shortName: 'The Space',
    city: 'Montesilvano',
    color: 'orange',
    url: 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
  },
  {
    id: 'movieplex-aquila',
    name: "Movieplex L'Aquila",
    shortName: 'Movieplex',
    city: "L'Aquila",
    color: 'red',
    url: 'https://movieplexlaquila.movieplex.it/',
  },
];

const OFFICIAL_CINEMA_URLS = Object.fromEntries(CINEMAS.map((c) => [c.id, c.url]));

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7',
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
  'Sec-CH-UA': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  'Sec-CH-UA-Mobile': '?0',
  'Sec-CH-UA-Platform': '"Windows"',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1',
};

const IT_MONTHS = {
  gennaio: 1,
  gen: 1,
  febbraio: 2,
  feb: 2,
  marzo: 3,
  mar: 3,
  aprile: 4,
  apr: 4,
  maggio: 5,
  mag: 5,
  giugno: 6,
  giu: 6,
  luglio: 7,
  lug: 7,
  agosto: 8,
  ago: 8,
  settembre: 9,
  set: 9,
  ottobre: 10,
  ott: 10,
  novembre: 11,
  nov: 11,
  dicembre: 12,
  dic: 12,
};

// --- Date helpers (Europe/Rome) ---

function getRomeTodayISO() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getRomeTimeHHMM() {
  return new Intl.DateTimeFormat('it-IT', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
}

function addDaysISO(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function formatDateMeta(isoDate, todayISO) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const tomorrowISO = addDaysISO(todayISO, 1);

  const weekday = new Intl.DateTimeFormat('it-IT', {
    timeZone: TIMEZONE,
    weekday: 'short',
  }).format(dt);
  const dayNum = new Intl.DateTimeFormat('it-IT', {
    timeZone: TIMEZONE,
    day: 'numeric',
  }).format(dt);
  const monthShort = new Intl.DateTimeFormat('it-IT', {
    timeZone: TIMEZONE,
    month: 'short',
  }).format(dt);

  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/\.$/, '');
  const shortLabel = `${cap(weekday)} ${dayNum} ${cap(monthShort)}`;

  let label = shortLabel;
  if (isoDate === todayISO) label = 'Oggi';
  else if (isoDate === tomorrowISO) label = 'Domani';

  return { date: isoDate, label, shortLabel };
}

function formatShortItDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const weekday = new Intl.DateTimeFormat('it-IT', { timeZone: TIMEZONE, weekday: 'short' }).format(dt);
  const monthShort = new Intl.DateTimeFormat('it-IT', { timeZone: TIMEZONE, month: 'short' }).format(dt);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/\.$/, '');
  return `${cap(weekday)} ${d} ${cap(monthShort)}`;
}

function resolveItalianDayMonthToISO(dayNum, monthName, todayISO) {
  const month = IT_MONTHS[monthName?.toLowerCase()];
  if (!month || !dayNum) return null;
  const todayYear = Number(todayISO.slice(0, 4));
  const todayMonth = Number(todayISO.slice(5, 7));
  let year = todayYear;
  if (todayMonth >= 11 && month <= 2) year = todayYear + 1;
  else if (todayMonth <= 2 && month >= 11) year = todayYear - 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(Number(dayNum)).padStart(2, '0')}`;
}

function expandDateRange(startISO, endISO) {
  if (!startISO || !endISO || endISO < startISO) return startISO ? [startISO] : [];
  const out = [];
  let cur = startISO;
  for (let i = 0; i < 31 && cur <= endISO; i++) {
    out.push(cur);
    cur = addDaysISO(cur, 1);
  }
  return out;
}

function parseItalianDateDDMMYYYY(str) {
  const m = String(str || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function applyUciJsonLd(entry, html) {
  const ldMatch = String(html || '').match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i);
  if (!ldMatch) return;
  try {
    const ld = JSON.parse(ldMatch[1]);
    const dur = parseIsoDuration(ld.duration);
    if (dur) entry.durationMinutes = dur;
    if (!entry.genres.length && Array.isArray(ld.genre)) {
      entry.genres = ld.genre.map(capitalizeGenre).filter(Boolean);
    }
    if (!entry.poster && ld.image) entry.poster = ld.image;
    if (
      !entry.releaseDate &&
      typeof ld.datePublished === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(ld.datePublished)
    ) {
      entry.releaseDate = ld.datePublished;
    }
  } catch {
    // ignore invalid JSON-LD
  }
}

function parseIsoDuration(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!m) return null;
  const hours = Number(m[1] || 0);
  const mins = Number(m[2] || 0);
  const total = hours * 60 + mins;
  return total > 0 ? total : null;
}

// --- Network & concurrency helpers ---

async function fetchWithRetry(url, opts = {}, retries = 3) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { ...DEFAULT_HEADERS, ...opts.headers },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok && i < retries && (res.status >= 500 || res.status === 429)) {
        const retryAfter = Number(res.headers.get('retry-after') || 0);
        const waitMs = retryAfter > 0 ? retryAfter * 1000 : 1200 * (i + 1);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < retries) await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fetchText(url, opts = {}) {
  const res = await fetchWithRetry(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function mergeCookies(...cookieLists) {
  const jar = new Map();
  for (const list of cookieLists) {
    if (!list) continue;
    for (const raw of list) {
      const pair = String(raw).split(';')[0].trim();
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

// --- Playwright browser fallback helper (for Cloudflare on datacenter IPs) ---

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}

async function launchBrowserContext() {
  const { chromium } = await import('playwright-core');
  const executablePath = findChromeExecutable();
  const launchOpts = {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-dev-shm-usage',
    ],
  };
  if (executablePath) launchOpts.executablePath = executablePath;

  const browser = await chromium.launch(launchOpts);
  const context = await browser.newContext({
    userAgent: DEFAULT_HEADERS['User-Agent'],
    locale: 'it-IT',
    timezoneId: TIMEZONE,
    viewport: { width: 1280, height: 800 },
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  return { browser, context };
}

// --- Title normalization & smart deduplication ---

function stripAccents(str) {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function cleanDisplayTitle(title) {
  let t = title
    .replace(/\s+/g, ' ')
    .replace(/\bC\.?A\.?\b/gi, '')
    .replace(/\s*[-–—]\s*Lingua originale\b/gi, '')
    .replace(/\s*[-–—]\s*V\.?\s*O\.?\b/gi, '')
    .replace(/\s*\(V\.?\s*O\.?\)/gi, '')
    .replace(/\s*\(re-?release\)/gi, '')
    .replace(/\s*\(ebenezer\)/gi, '')
    .replace(/^Anteprima:\s*/i, '')
    .replace(/^Una cena al cinema:\s*/i, '')
    .replace(/\s*[-–—]\s*Infinity Vision\b/gi, '')
    .replace(/\s*[-–—]\s*3D\b/gi, '')
    .replace(/\s+4K\b/gi, '')
    .replace(/\s+3D\b/gi, '')
    .replace(/\s*[-–—]\s*\d+(?:°|º|mo|esimo)?\s*Anniversario\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s\-–—:.]+$/, (m) => (m.includes('!') ? '!' : ''))
    .trim();

  const letters = t.replace(/[^a-zA-ZÀ-ÿ]/g, '');
  if (letters.length > 3 && letters === letters.toUpperCase()) {
    t = t
      .toLowerCase()
      .replace(/(^|\s|['’‘:-])([a-zà-ÿ])/g, (_, sep, ch) => sep + ch.toUpperCase());
  }
  return t;
}

function normalizeTitleKey(title) {
  let s = stripAccents(title).toLowerCase();
  s = s
    .replace(/^anteprima\s*[:\-–—]\s*/i, '')
    .replace(/^una cena al cinema\s*[:\-–—]\s*/i, '')
    .replace(/^evento\s*[:\-–—]\s*/i, '')
    .replace(/\s*[-–—]\s*lingua originale\b/gi, '')
    .replace(/\b(lingua originale|v\.?\s*o\.?|sub\s*ita)\b/gi, '')
    .replace(/\(\s*(?:re-?release|ebenezer)\s*\)/gi, '')
    .replace(/\bc\.?\s*a\.?\b/gi, '')
    .replace(/\b(4k|3d|2d|imax|isense)\b/gi, '')
    .replace(/\binfinity vision\b/gi, '')
    .replace(/\b\d+\s*(?:°|º|mo|esimo|o)?\s*anniversario\b/gi, '')
    .replace(/\bthe movie\b/gi, '')
    .replace(/\bspider[\s-]+man\b/gi, 'spiderman')
    .replace(/['’‘`'"“”.,!?;:()\[\]]+/g, ' ')
    .replace(/[-–—/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function normalizeTokenKey(title) {
  const stop = new Set(['e', 'ed', 'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'the']);
  return normalizeTitleKey(title)
    .split(' ')
    .filter((w) => w && !stop.has(w))
    .join(' ');
}

function splitMainAndSubtitle(title) {
  const cleaned = stripAccents(cleanDisplayTitle(title)).toLowerCase();
  const match = cleaned.match(/^(.+?)\s*(?::|\s[-–—]\s|[.!]\s)\s*(.+)$/);
  if (!match) return { main: normalizeTitleKey(cleaned), sub: '' };
  return {
    main: normalizeTitleKey(match[1]),
    sub: normalizeTitleKey(match[2]),
  };
}

function capitalizeGenre(g) {
  const s = g.trim().toLowerCase();
  if (!s) return '';
  if (s === 'dramma') return 'Drammatico';
  if (s === 'family') return 'Famiglia';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function slugifyId(str) {
  return stripAccents(str)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function decodeHtmlText(html) {
  if (!html) return '';
  return cheerio.load(`<div>${html}</div>`)('div').text().replace(/\s+/g, ' ').trim();
}

function unescapeRailsJsHtml(jsStr) {
  return jsStr
    .replace(/\\n/g, '\n')
    .replace(/\\'/g, "'")
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"');
}

// ============================================================================
// 1. CINEMA 18TICKETS (Multiplex Arca Spoltore & Movieplex L'Aquila)
// ============================================================================

async function scrape18TicketsCinema(cfg, allowedDates) {
  const { cinemaId, label, baseUrl, extraEventUrl = null } = cfg;
  console.log(`Scraping ${label} (${baseUrl.replace(/^https?:\/\//, '')})...`);
  const dateSet = new Set(allowedDates);

  // One single request returns all films across all upcoming dates ("+ Tutte Le Date")
  const jsResp = await fetchText(`${baseUrl}/film/fetch_films`, {
    headers: {
      Accept: 'text/javascript, application/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${baseUrl}/`,
    },
  });

  const listMatch =
    jsResp.match(/\$\("#movie-list"\)\.html\('([\s\S]*?)'\);\s*\$\("#technology-filters"\)/) ||
    jsResp.match(/\$\("#movie-list"\)\.html\('([\s\S]*?)'\);/);
  if (!listMatch) throw new Error(`Impossibile trovare #movie-list su ${baseUrl}`);

  const html = unescapeRailsJsHtml(listMatch[1]);
  const $ = cheerio.load(html);
  const filmsById = new Map();

  $('.movie--preview').each((_, el) => {
    const $card = $(el);
    const $titleLink = $card.find('a.movie__title').first();
    const rawTitle = $titleLink.text().replace(/\s+/g, ' ').trim();
    const href = $titleLink.attr('href') || '';
    const filmIdMatch = href.match(/\/film\/(\d+)/);
    if (!rawTitle || !filmIdMatch) return;

    const filmId = filmIdMatch[1];
    const baseFilmUrl = `${baseUrl}/film/${filmId}`;
    const poster = $card.find('.movie__images img').first().attr('src') || '';

    const labels = $card
      .find('.film-label')
      .map((__, l) => $(l).text().replace(/\s+/g, ' ').trim())
      .get()
      .filter(Boolean);

    const is3D = labels.some((l) => /\b3D\b/i.test(l)) || /\b3D\b/i.test(rawTitle);
    const isInfinity = labels.some((l) => /infinity vision/i.test(l));
    const isAnteprima = labels.some((l) => /anteprima/i.test(l));
    const isCena = labels.some((l) => /cena al cinema/i.test(l));
    const isMaratona = labels.some((l) => /maratona/i.test(l));

    if (!filmsById.has(filmId)) {
      filmsById.set(filmId, {
        cinemaId,
        filmId,
        rawTitle,
        poster,
        url: baseFilmUrl,
        durationMinutes: null,
        genres: [],
        synopsis: '',
        events: [],
        showtimesByDate: {},
        _eventDatesByType: new Map(),
      });
    }
    const entry = filmsById.get(filmId);
    if (!entry.poster && poster) entry.poster = poster;

    // Walk each day header (.time-select__place) and its adjacent <ul> of showtimes
    $card.find('.schedule-section-show .time-select__place').each((__, placeEl) => {
      const $place = $(placeEl);
      const dm = $place.text().match(/(\d{2})\/(\d{2})\/(\d{4})/);
      if (!dm) return;
      const dateStr = `${dm[3]}-${dm[2]}-${dm[1]}`;
      if (!dateSet.has(dateStr)) return;

      const $ulContainer = $place.parent().next();
      const dayShowtimes = [];

      $ulContainer.find('a[data-time]').each((___, aEl) => {
        const $a = $(aEl);
        const linkText = $a.text().replace(/\s+/g, ' ').trim();
        const tm = linkText.match(/\b([01]\d|2[0-3]):([0-5]\d)\b/);
        if (!tm) return;
        const time = `${tm[1]}:${tm[2]}`;
        const rawProjHref = $a.attr('href') || `${baseFilmUrl}?ref_date=${dateStr}`;
        const bookingUrl = rawProjHref.startsWith('http')
          ? rawProjHref
          : `${baseUrl}${rawProjHref}`;

        const tags = [];
        if (isAnteprima) tags.push('Anteprima');
        if (isCena) tags.push('Cena al Cinema');

        let format = '2D';
        if (is3D || /\b3D\b/i.test(linkText)) format = '3D';
        else if (isInfinity) format = 'Infinity Vision';

        if (!dayShowtimes.some((s) => s.time === time && s.format === format)) {
          dayShowtimes.push({
            time,
            format,
            ...(tags.length ? { tags } : {}),
            bookingUrl,
          });
        }
      });

      if (dayShowtimes.length === 0) return;

      if (!entry.showtimesByDate[dateStr]) entry.showtimesByDate[dateStr] = [];
      for (const st of dayShowtimes) {
        if (!entry.showtimesByDate[dateStr].some((x) => x.time === st.time && x.format === st.format)) {
          entry.showtimesByDate[dateStr].push(st);
        }
      }

      for (const lbl of labels) {
        if (/^(?:3D ARCA|2D|RECLINER)$/i.test(lbl)) continue;
        if (!entry._eventDatesByType.has(lbl)) entry._eventDatesByType.set(lbl, new Set());
        entry._eventDatesByType.get(lbl).add(dateStr);
      }
      if (isMaratona && !entry._eventDatesByType.has('Maratona')) {
        entry._eventDatesByType.set('Maratona', new Set([dateStr]));
      }
    });
  });

  // Gentle sequential enrichment (avoids 18tickets 429 rate-limit)
  for (const entry of filmsById.values()) {
    if (Object.keys(entry.showtimesByDate).length === 0) continue;
    try {
      await new Promise((r) => setTimeout(r, 200));
      const fHtml = await fetchText(entry.url);
      const $f = cheerio.load(fHtml);
      const durMatch = $f('.movie__time').first().text().match(/(\d{2,3})\s*min/i);
      if (durMatch) entry.durationMinutes = Number(durMatch[1]);

      const genreText = $f('.movie__option:contains("Genere")').first().text();
      const gm = genreText.match(/Genere:\s*([A-Za-zÀ-ÿ,\s/-]+)/i);
      if (gm) {
        entry.genres = gm[1]
          .split(/[,/]/)
          .map(capitalizeGenre)
          .filter((g) => g && g.length < 30);
      }

      const plot = $f('.movie__describe').first().text().replace(/\s+/g, ' ').trim();
      if (plot) entry.synopsis = plot.slice(0, 360);
    } catch {
      // ignore individual metadata failure
    }

    for (const [lbl, dSet] of entry._eventDatesByType.entries()) {
      const dates = [...dSet].sort();
      let badge = lbl;
      if (/^anteprima$/i.test(lbl)) badge = 'Anteprima';
      else if (/cena al cinema/i.test(lbl)) badge = 'Una Cena al Cinema';
      else if (/infinity vision/i.test(lbl)) badge = 'Infinity Vision';

      entry.events.push({
        cinemaId,
        type: 'evento',
        badge,
        validity:
          dates.length === 1
            ? `${formatShortItDate(dates[0])} (${label})`
            : `${dates.map(formatShortItDate).join(', ')} (${label})`,
        dates,
        description: `${cleanDisplayTitle(entry.rawTitle)} — ${badge}`,
        url: `${entry.url}?ref_date=${dates[0] || allowedDates[0]}`,
      });
    }

    delete entry._eventDatesByType;
  }

  // Optional promo price enrichment (e.g. multicinema.it/Eventi for Arca)
  if (extraEventUrl) {
    try {
      const evHtml = await fetchText(extraEventUrl);
      const $ev = cheerio.load(evHtml);
      $ev('.grid_9 .item_small').each((_, el) => {
        const rawTitle = $ev(el).find('h3 a').first().text().replace(/\s+/g, ' ').trim();
        const promoText = $ev(el).find('.bt_acquista').text().replace(/\s+/g, ' ').trim();
        const priceMatch = promoText.match(/INGRESSO:\s*([^-\n]+?)(?:\s*-->|$)/i);
        if (!rawTitle || !priceMatch) return;

        const key = normalizeTitleKey(rawTitle);
        for (const entry of filmsById.values()) {
          if (normalizeTitleKey(entry.rawTitle) === key && entry.events.length > 0) {
            entry.events[0].validity += ` • Ingresso ${priceMatch[1].trim()}`;
          }
        }
      });
    } catch {
      // optional supplemental promo detail
    }
  }

  return [...filmsById.values()].filter((e) => Object.keys(e.showtimesByDate).length > 0);
}

function scrapeArca18Tickets(allowedDates) {
  return scrape18TicketsCinema(
    {
      cinemaId: 'arca',
      label: 'Multiplex Arca',
      baseUrl: 'https://arca.multicinema.18tickets.it',
      extraEventUrl: 'https://multicinema.it/Eventi?cinema=arca',
    },
    allowedDates
  );
}

function scrapeMovieplexAquila18Tickets(allowedDates) {
  return scrape18TicketsCinema(
    {
      cinemaId: 'movieplex-aquila',
      label: "Movieplex L'Aquila",
      baseUrl: 'https://movieplexlaquila.movieplex.it',
    },
    allowedDates
  );
}

// ============================================================================
// 2. UCI CINEMAS MEGALO (CHIETI) - ucicinemas.it
// ============================================================================

function extractRscText(html) {
  const chunks = [];
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)) {
    try {
      chunks.push(JSON.parse(`"${m[1]}"`));
    } catch {
      chunks.push(m[1]);
    }
  }
  return chunks.join('\n');
}

function extractBalancedJson(str, startIdx) {
  const open = str[startIdx];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = startIdx; i < str.length; i++) {
    const ch = str[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return str.slice(startIdx, i + 1);
    }
  }
  return null;
}

function parseUciOfferDates(text, todayISO) {
  const rangeMatch = text.match(/dal\s+(\d{1,2})\s+al\s+(\d{1,2})\s+([a-zà]+)/i);
  if (rangeMatch) {
    const s = resolveItalianDayMonthToISO(rangeMatch[1], rangeMatch[3], todayISO);
    const e = resolveItalianDayMonthToISO(rangeMatch[2], rangeMatch[3], todayISO);
    if (s && e) return expandDateRange(s, e);
  }
  const untilMatch = text.match(/fino\s+al\s+(\d{1,2})\s+([a-zà]+)/i);
  if (untilMatch) {
    const e = resolveItalianDayMonthToISO(untilMatch[1], untilMatch[2], todayISO);
    if (e) return expandDateRange(todayISO, e);
  }
  const singleMatch = text.match(
    /\b(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/i
  );
  if (singleMatch && !/dal\s+\d{1,2}/i.test(text)) {
    const d = resolveItalianDayMonthToISO(singleMatch[1], singleMatch[2], todayISO);
    if (d) return [d];
  }
  return [];
}

function parseUciOffersHtml(offersHtml, todayISO, dateSet) {
  const offersByMovieSlug = new Map();
  if (!offersHtml) return offersByMovieSlug;
  const offersRsc = extractRscText(offersHtml);
  const offersIdx = offersRsc.indexOf('"offers":[');
  if (offersIdx === -1) return offersByMovieSlug;

  const arrJson = extractBalancedJson(offersRsc, offersIdx + '"offers":'.length);
  if (!arrJson) return offersByMovieSlug;

  try {
    const offers = JSON.parse(arrJson);
    for (const off of offers) {
      if (!off.title) continue;
      const titleClean = decodeHtmlText(off.title);
      const abs = decodeHtmlText(off.abstract || '');
      const cond = decodeHtmlText(off.condensed_abstract || '');
      const textBlob = `${titleClean} ${abs} ${cond}`;

      const isPromoEvent =
        /poster|omaggio|gadget|maratona|ticket esclusivo|artwork|cosplay|anteprima|menù da collezione/i.test(
          textBlob
        );
      if (!isPromoEvent) continue;

      if (Array.isArray(off.theatres) && off.theatres.length > 0) {
        const hasMegalo = off.theatres.some((t) =>
          /megalo/i.test(typeof t === 'string' ? t : t?.slug || JSON.stringify(t))
        );
        if (!hasMegalo) continue;
      }

      const linkedSlugs = new Set();
      const ctaSlug = off.cta_link?.match(/\/film\/([a-z0-9-]+)/)?.[1];
      if (ctaSlug) linkedSlugs.add(ctaSlug);
      if (Array.isArray(off.movies)) {
        for (const mv of off.movies) {
          if (mv?.slug) linkedSlugs.add(mv.slug);
        }
      }
      if (!linkedSlugs.size) continue;

      let badge = 'Promo UCI';
      if (/poster/i.test(titleClean)) badge = 'Poster esclusivo in omaggio';
      else if (/menù da collezione/i.test(titleClean)) badge = 'Menù e gadget da collezione';
      else if (/gadget|ticket esclusivo/i.test(textBlob)) badge = 'Gadget in omaggio';
      else if (/maratona/i.test(titleClean)) badge = 'Maratona Saga Completa';
      else if (/anteprima/i.test(titleClean)) badge = 'Anteprima';
      else if (/cosplay/i.test(titleClean)) badge = 'Evento Cosplay';

      const parsedDates = parseUciOfferDates(`${cond} ${abs}`, todayISO);
      if (parsedDates.length > 0 && parsedDates.every((d) => d < todayISO)) continue;

      const validity = cond || abs || titleClean;

      for (const slug of linkedSlugs) {
        if (!offersByMovieSlug.has(slug)) offersByMovieSlug.set(slug, []);
        offersByMovieSlug.get(slug).push({
          cinemaId: 'uci-megalo',
          type: /maratona|cosplay/i.test(titleClean) ? 'evento' : 'promo',
          badge,
          validity,
          dates: parsedDates.filter((d) => dateSet.has(d)),
          description: abs && cond && abs !== cond ? `${titleClean} — ${abs}` : titleClean,
          url: `https://ucicinemas.it/promozioni/offerte/${off.slug}`,
        });
      }
    }
  } catch {
    // ignore
  }
  return offersByMovieSlug;
}

function parseUciDayHtmlIntoMap(day, html, filmsBySlug) {
  const rsc = extractRscText(html);
  const itemsMap = new Map();
  const itemsIdx = rsc.indexOf('"items":[{"item_id":');
  if (itemsIdx !== -1) {
    const arrStr = extractBalancedJson(rsc, itemsIdx + '"items":'.length);
    if (arrStr) {
      try {
        for (const it of JSON.parse(arrStr)) {
          itemsMap.set(it.item_id, it);
        }
      } catch {
        // ignore
      }
    }
  }

  const $ = cheerio.load(html);
  const processedSlugsForDay = new Set();

  $('div[id]').each((_, el) => {
    const slug = $(el).attr('id');
    if (!slug || processedSlugsForDay.has(slug)) return;
    const $card = $(el);
    const $showLinks = $card.find(`a[href^="/movies/${slug}/acquista/"]`);
    if ($showLinks.length === 0) return;

    processedSlugsForDay.add(slug);
    const itemMeta = itemsMap.get(slug);
    const rawTitle =
      itemMeta?.item_name || $card.find('h2').first().text().replace(/\s+/g, ' ').trim();
    if (!rawTitle) return;

    let poster = '';
    const bgStyle = $card.find('[style*="background-image"]').first().attr('style') || '';
    const bgMatch = bgStyle.match(/url\((?:&quot;|"|')?(https?:\/\/[^)"'&]+)(?:&quot;|"|')?\)/i);
    if (bgMatch) poster = bgMatch[1];

    const synopsis = $card
      .find('[data-slot="safe-html"]')
      .first()
      .text()
      .replace(/Si ricorda che il film inizia circa \d+ minuti dopo.*$/i, '')
      .replace(/^CONTENUTO ALTERNATIVO\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    const genres = itemMeta?.item_category3
      ? itemMeta.item_category3.split(',').map(capitalizeGenre).filter(Boolean)
      : [];

    if (!filmsBySlug.has(slug)) {
      filmsBySlug.set(slug, {
        cinemaId: 'uci-megalo',
        slug,
        rawTitle,
        poster,
        url: `https://ucicinemas.it/film/${slug}`,
        durationMinutes: null,
        genres,
        synopsis: synopsis.slice(0, 360),
        events: [],
        showtimesByDate: {},
      });
    }

    const entry = filmsBySlug.get(slug);
    if (!entry.poster && poster) entry.poster = poster;
    if (!entry.genres.length && genres.length) entry.genres = genres;

    if (!entry.showtimesByDate[day]) entry.showtimesByDate[day] = [];

    $card.find('.border-t-blue-5 > div > div').each((__, fmtBlock) => {
      const $blk = $(fmtBlock);
      const fmtLabel = $blk.find('> div').first().text().replace(/\s+/g, ' ').trim() || '2D';
      $blk.find(`a[href^="/movies/${slug}/acquista/"]`).each((___, aEl) => {
        const $a = $(aEl);
        const time = $a.text().trim();
        const href = $a.attr('href') || '';
        const price = $a.parent().find('.text-accent').text().replace(/\s+/g, ' ').trim();
        if (/^\d{2}:\d{2}$/.test(time)) {
          entry.showtimesByDate[day].push({
            time,
            format: fmtLabel,
            ...(price ? { price } : {}),
            bookingUrl: `https://ucicinemas.it${href}`,
          });
        }
      });
    });

    if (!entry.showtimesByDate[day].length) {
      $showLinks.each((__, aEl) => {
        const $a = $(aEl);
        const time = $a.text().trim();
        const href = $a.attr('href') || '';
        const price = $a.parent().find('.text-accent').text().replace(/\s+/g, ' ').trim();
        if (/^\d{2}:\d{2}$/.test(time)) {
          entry.showtimesByDate[day].push({
            time,
            format: '2D',
            ...(price ? { price } : {}),
            bookingUrl: `https://ucicinemas.it${href}`,
          });
        }
      });
    }
  });
}

async function scrapeUciMegaloFetch(allowedDates) {
  const todayISO = allowedDates[0];
  const dateSet = new Set(allowedDates);

  const [baseHtml, caHtml, offersHtml] = await Promise.all([
    fetchText('https://ucicinemas.it/cinema/uci-cinemas-megalo'),
    fetchText('https://ucicinemas.it/programs/ca-film-evento').catch(() => ''),
    fetchText('https://ucicinemas.it/offerte').catch(() => ''),
  ]);

  const baseRsc = extractRscText(baseHtml);
  const daysMatch = baseRsc.match(/"days":(\[[^\]]+\])/);
  let availableDays = [];
  if (daysMatch) {
    try {
      availableDays = JSON.parse(daysMatch[1]).filter((d) => dateSet.has(d));
    } catch {
      availableDays = [];
    }
  }
  if (!availableDays.length) availableDays = allowedDates;

  const caEventSlugs = new Set([...caHtml.matchAll(/\/film\/([a-z0-9-]+)/g)].map((m) => m[1]));
  const offersByMovieSlug = parseUciOffersHtml(offersHtml, todayISO, dateSet);

  const dayResults = await mapConcurrent(availableDays, 4, async (day) => {
    const html =
      day === availableDays[0] && baseHtml.includes(`programming-${day}`)
        ? baseHtml
        : await fetchText(`https://ucicinemas.it/cinema/uci-cinemas-megalo?day=${day}`);
    return { day, html };
  });

  const filmsBySlug = new Map();
  for (const { day, html } of dayResults) {
    parseUciDayHtmlIntoMap(day, html, filmsBySlug);
  }

  await mapConcurrent([...filmsBySlug.values()], 5, async (entry) => {
    try {
      const html = await fetchText(`https://ucicinemas.it/film/${entry.slug}`);
      applyUciJsonLd(entry, html);
    } catch {
      // ignore
    }

    if (caEventSlugs.has(entry.slug) || /\bC\.A\.$/i.test(entry.rawTitle)) {
      const anniv = entry.rawTitle.match(/(\d+(?:°|º|mo|esimo)?\s*Anniversario)/i);
      const badge = anniv
        ? `${anniv[1]} (Evento)`
        : /live viewing/i.test(entry.rawTitle)
          ? 'Live Viewing'
          : 'Film Evento (C.A.)';
      entry.events.push({
        cinemaId: 'uci-megalo',
        type: 'evento',
        badge,
        validity: 'Proiezione Contenuto Alternativo UCI',
        dates: Object.keys(entry.showtimesByDate),
        description: entry.rawTitle,
        url: entry.url,
      });
    }

    const extraOffers = offersByMovieSlug.get(entry.slug) || [];
    const playingDates = new Set(Object.keys(entry.showtimesByDate));
    for (const off of extraOffers) {
      if (!entry.events.some((e) => e.badge === off.badge && e.validity === off.validity)) {
        const scopedDates = off.dates.length
          ? off.dates.filter((d) => playingDates.has(d))
          : [...playingDates];
        entry.events.push({ ...off, dates: scopedDates });
      }
    }
  });

  return [...filmsBySlug.values()];
}

async function scrapeUciMegaloBrowser(allowedDates) {
  const todayISO = allowedDates[0];
  const dateSet = new Set(allowedDates);
  const { browser, context } = await launchBrowserContext();

  try {
    const page = await context.newPage();
    await page.goto('https://ucicinemas.it/cinema/uci-cinemas-megalo', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page
      .waitForFunction(() => !document.title.includes('Just a moment') && document.body.innerHTML.length > 10000, {
        timeout: 8000,
      })
      .catch(() => {});
    await page.waitForTimeout(1000);

    const baseHtml = await page.content();
    const baseRsc = extractRscText(baseHtml);
    const daysMatch = baseRsc.match(/"days":(\[[^\]]+\])/);
    let availableDays = [];
    if (daysMatch) {
      try {
        availableDays = JSON.parse(daysMatch[1]).filter((d) => dateSet.has(d));
      } catch {
        availableDays = [];
      }
    }
    if (!availableDays.length) availableDays = allowedDates;

    const { caHtml, offersHtml, dayHtmls } = await page.evaluate(async (days) => {
      const fetchStr = async (u) => {
        try {
          const r = await fetch(u, { credentials: 'include' });
          return r.ok ? await r.text() : '';
        } catch {
          return '';
        }
      };
      const [caHtml, offersHtml] = await Promise.all([
        fetchStr('/programs/ca-film-evento'),
        fetchStr('/offerte'),
      ]);
      const dayHtmls = {};
      for (const d of days) {
        dayHtmls[d] = await fetchStr(`/cinema/uci-cinemas-megalo?day=${d}`);
      }
      return { caHtml, offersHtml, dayHtmls };
    }, availableDays);

    const caEventSlugs = new Set([...caHtml.matchAll(/\/film\/([a-z0-9-]+)/g)].map((m) => m[1]));
    const offersByMovieSlug = parseUciOffersHtml(offersHtml, todayISO, dateSet);
    const filmsBySlug = new Map();

    for (const d of availableDays) {
      const html = dayHtmls[d] || (d === availableDays[0] ? baseHtml : '');
      if (html) parseUciDayHtmlIntoMap(d, html, filmsBySlug);
    }

    const slugs = [...filmsBySlug.keys()];
    if (slugs.length > 0) {
      const filmHtmls = await page.evaluate(async (slugList) => {
        const out = {};
        for (const slug of slugList) {
          try {
            const r = await fetch(`/film/${slug}`, { credentials: 'include' });
            if (r.ok) out[slug] = await r.text();
          } catch {
            // ignore
          }
        }
        return out;
      }, slugs);

      for (const entry of filmsBySlug.values()) {
        applyUciJsonLd(entry, filmHtmls[entry.slug]);

        if (caEventSlugs.has(entry.slug) || /\bC\.A\.$/i.test(entry.rawTitle)) {
          entry.events.push({
            cinemaId: 'uci-megalo',
            type: 'evento',
            badge: 'Film Evento (C.A.)',
            validity: 'Proiezione Contenuto Alternativo UCI',
            dates: Object.keys(entry.showtimesByDate),
            description: entry.rawTitle,
            url: entry.url,
          });
        }

        const extraOffers = offersByMovieSlug.get(entry.slug) || [];
        const playingDates = new Set(Object.keys(entry.showtimesByDate));
        for (const off of extraOffers) {
          if (!entry.events.some((e) => e.badge === off.badge && e.validity === off.validity)) {
            const scopedDates = off.dates.length
              ? off.dates.filter((d) => playingDates.has(d))
              : [...playingDates];
            entry.events.push({ ...off, dates: scopedDates });
          }
        }
      }
    }

    return [...filmsBySlug.values()];
  } finally {
    await browser.close();
  }
}

async function scrapeUciMegalo(allowedDates) {
  console.log('Scraping UCI Cinemas Megalò (Chieti)...');
  try {
    const entries = await scrapeUciMegaloFetch(allowedDates);
    if (entries.length > 0) return entries;
  } catch (err) {
    console.warn(`[uci-megalo] fetch diretto fallito (${err.message}), provo browser headless...`);
  }
  return scrapeUciMegaloBrowser(allowedDates);
}

// ============================================================================
// 3. THE SPACE CINEMA (MONTESILVANO) - thespacecinema.it
// ============================================================================

function collectSitecoreTexts(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (typeof node.value === 'string' && node.value.length > 20) {
    out.push(node.value);
  }
  if (Array.isArray(node)) {
    for (const item of node) collectSitecoreTexts(item, out);
  } else {
    for (const v of Object.values(node)) collectSitecoreTexts(v, out);
  }
  return out;
}

function collectTheSpaceArticles(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.title?.value && node.linkToArticle?.href) {
    out.push({
      title: node.title.value.trim(),
      href: node.linkToArticle.href,
    });
  }
  for (const v of Object.values(node)) collectTheSpaceArticles(v, out);
  return out;
}

function parseTheSpaceArticleHtml(url, listedTitle, html, todayISO, dateSet) {
  const promos = [];
  const ndMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!ndMatch) return promos;
  const nd = JSON.parse(ndMatch[1]);
  const mainPl = nd.props?.pageProps?.layoutData?.sitecore?.route?.placeholders?.['jss-main'];
  const rawTexts = collectSitecoreTexts(mainPl);
  const cleanTexts = rawTexts
    .map((t) => decodeHtmlText(t))
    .filter((t) => t.length > 25 && !/newsletter|cookie|privacy/i.test(t));

  const fullText = cleanTexts.join(' ');
  if (!fullText) return promos;

  const slug = url.split('/').pop();

  if (slug === 'dune-parte-tre') {
    if (/Montesilvano/i.test(fullText)) {
      const mTimes = fullText.match(
        /Montesilvano[^:]*:\s*Dune Parte Uno ore (\d{2}:\d{2})\s*Dune Parte Due ore (\d{2}:\d{2})\s*Anteprima Dune Parte Tre ore (\d{2}:\d{2})/i
      );
      promos.push({
        filmKey: 'dune parte tre',
        cinemaId: 'the-space',
        type: 'evento',
        badge: 'Maratona Dune (3 film)',
        validity: mTimes
          ? `Mar 15 Dic a Montesilvano: Parte 1 (${mTimes[1]}), Parte 2 (${mTimes[2]}), Anteprima Parte 3 (${mTimes[3]})`
          : 'Mar 15 Dic: intera trilogia di Dune sul grande schermo',
        dates: dateSet.has('2026-12-15') ? ['2026-12-15'] : [],
        description:
          'Biglietto valido per tutti e tre i film della maratona (o anche solo per l’anteprima di Dune: Parte Tre).',
        url,
      });
    }
    if (/DUNE: PARTE DUE \(RE-RELEASE\)/i.test(fullText)) {
      promos.push({
        filmKey: 'dune parte due',
        cinemaId: 'the-space',
        type: 'promo',
        badge: 'Contenuto inedito Dune 3',
        validity: 'Dal 12 Dic: contenuto inedito di Dune: Parte Tre a fine proiezione',
        dates: [],
        description:
          'Al termine di ogni spettacolo di Dune: Parte Due è incluso un contenuto inedito di Dune: Parte Tre.',
        url,
      });
    }
    return promos;
  }

  const singleDayMatch = fullText.match(
    /Acquista online[^.]{0,90}?(?:lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica)\s+(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)[^.]*?e ricevi\s+([^.!]+)[.!]/i
  );

  if (singleDayMatch) {
    const targetISO = resolveItalianDayMonthToISO(singleDayMatch[1], singleDayMatch[2], todayISO);
    if (targetISO && targetISO < todayISO) return promos;

    const rewardRaw = singleDayMatch[3].replace(/\s+/g, ' ').trim();
    let badge = 'Gadget in omaggio';
    if (/character ticket/i.test(rewardRaw)) badge = 'Character Ticket in omaggio';
    else if (/poster/i.test(rewardRaw)) badge = 'Poster in omaggio';
    else if (/card/i.test(rewardRaw)) badge = 'Card esclusiva in omaggio';
    else if (/sticker/i.test(rewardRaw)) badge = 'Sticker in omaggio';
    else if (/tovaglietta/i.test(rewardRaw)) badge = 'Tovaglietta in omaggio';

    const sentenceMatch = fullText.match(/Acquista online[^.!]+[.!]/i);
    const targetLabel = targetISO ? formatShortItDate(targetISO) : `${singleDayMatch[1]} ${singleDayMatch[2]}`;

    promos.push({
      filmKey: normalizeTitleKey(listedTitle.replace(/^(gadget|menù|menu)\s+/i, '')),
      cinemaId: 'the-space',
      type: 'promo',
      badge,
      validity: `Solo ${targetLabel} (acquisto online)`,
      dates: targetISO && dateSet.has(targetISO) ? [targetISO] : [],
      description: sentenceMatch ? sentenceMatch[0].trim() : fullText.slice(0, 200),
      url,
    });
    return promos;
  }

  if (/^men[uù]/i.test(listedTitle) || slug.startsWith('menu-')) {
    const startMatch = fullText.match(
      /Da\s+(?:lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica)\s+(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)/i
    );
    const startISO = startMatch
      ? resolveItalianDayMonthToISO(startMatch[1], startMatch[2], todayISO)
      : null;
    if (startISO && startISO < addDaysISO(todayISO, -30)) return promos;

    const menuSentence = fullText.match(/[^.]*(?:menù|bucket|cup|tovaglietta)[^.]*\./i)?.[0]?.trim();
    const startLabel = startISO ? `dal ${formatShortItDate(startISO)}` : '';
    promos.push({
      filmKey: normalizeTitleKey(listedTitle.replace(/^(gadget|menù|menu)\s+/i, '')),
      cinemaId: 'the-space',
      type: 'promo',
      badge: 'Menù / Gadget al bar',
      validity: `Al bar ${startLabel} fino a esaurimento scorte`.replace(/\s+/g, ' ').trim(),
      dates: [],
      description: menuSentence || listedTitle,
      url,
    });
  }

  return promos;
}

async function fetchTheSpacePromos(todayISO, dateSet, cookieHeader) {
  const candidateUrls = new Map();
  const extraHeaders = cookieHeader ? { Cookie: cookieHeader } : {};

  try {
    const ncHtml = await fetchText('https://www.thespacecinema.it/notizie-concorsi', {
      headers: extraHeaders,
    });
    const ndMatch = ncHtml.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (ndMatch) {
      const nd = JSON.parse(ndMatch[1]);
      for (const art of collectTheSpaceArticles(nd)) {
        if (/^(gadget|menù|menu|dune:|saluti)/i.test(art.title)) {
          candidateUrls.set(`https://www.thespacecinema.it${art.href}`, art.title);
        }
      }
    }
  } catch {
    // ignore
  }

  try {
    const smXml = await fetchText('https://www.thespacecinema.it/sitemap.xml', {
      headers: extraHeaders,
    });
    for (const m of smXml.matchAll(
      /<loc>(https:\/\/www\.thespacecinema\.it\/notizie-concorsi\/(?:gadget|menu)-[^<]+)<\/loc>/gi
    )) {
      if (!candidateUrls.has(m[1])) {
        candidateUrls.set(m[1], '');
      }
    }
  } catch {
    // ignore
  }

  const urlsToFetch = [...candidateUrls.keys()].filter((u) => {
    const title = candidateUrls.get(u) || '';
    if (title) return true;
    return /dune|rocky|shrek|madoka|hexe|avengers|doomsday|scrooge|buddy|hunger|behemoth|corsetto|fragole|conan|dio-ride/i.test(
      u
    );
  });

  const promos = [];
  await mapConcurrent(urlsToFetch, 5, async (url) => {
    try {
      const html = await fetchText(url, { headers: extraHeaders });
      const listedTitle = candidateUrls.get(url) || url.split('/').pop().replace(/-/g, ' ');
      promos.push(...parseTheSpaceArticleHtml(url, listedTitle, html, todayISO, dateSet));
    } catch {
      // ignore
    }
  });

  return promos;
}

function buildTheSpaceEntriesFromJson(filmsJson, newsPromos, dateSet) {
  const results = [];
  for (const f of filmsJson?.result || []) {
    const showtimesByDate = {};
    const midnightDates = new Set();
    const midnightTimes = [];
    let hasLive = false;

    for (const sg of f.showingGroups || []) {
      const groupDate = (sg.date || '').slice(0, 10);
      for (const s of sg.sessions || []) {
        const sessionDate = (s.startTime || '').slice(0, 10) || groupDate;
        if (!dateSet.has(sessionDate)) continue;

        const time = (s.startTime || '').slice(11, 16);
        if (!/^\d{2}:\d{2}$/.test(time)) continue;

        const attrs = s.attributes || [];
        const formats = attrs
          .filter((a) => a.attributeType === 'Session' && a.name)
          .map((a) => a.name.trim());
        const isOriginalLang = attrs.some(
          (a) =>
            (a.attributeType === 'Language' || a.attributeType === 'Session_Language') &&
            /lingua originale|\bo\.?v\.?\b|\bv\.?o\.?\b/i.test(
              `${a.name || ''} ${a.shortName || ''} ${a.value || ''}`
            )
        );
        const specials = attrs
          .filter((a) => a.attributeType === 'Session_Special' && a.name)
          .map((a) => a.name.trim());

        const tags = [];
        if (isOriginalLang) tags.push('Lingua orig.');
        if (s.isMidnightSession) {
          tags.push('Mezzanotte');
          midnightDates.add(sessionDate);
          midnightTimes.push(`${formatShortItDate(sessionDate)} ${time}`);
        }
        for (const sp of specials) {
          tags.push(sp);
          if (/diretta/i.test(sp)) hasLive = true;
        }

        const formatStr = formats.length ? formats.join(' • ') : '2D';
        if (!showtimesByDate[sessionDate]) showtimesByDate[sessionDate] = [];
        showtimesByDate[sessionDate].push({
          time,
          format: formatStr,
          ...(tags.length ? { tags } : {}),
          ...(s.formattedPrice ? { price: s.formattedPrice } : {}),
          bookingUrl: s.bookingUrl
            ? `https://www.thespacecinema.it${s.bookingUrl}`
            : f.filmUrl || OFFICIAL_CINEMA_URLS['the-space'],
        });
      }
    }

    if (Object.keys(showtimesByDate).length === 0) continue;

    const events = [];
    const attrNames = new Set((f.filmAttributes || []).map((a) => a.name));

    if (attrNames.has('BACK ON THE BIG SCREEN')) {
      events.push({
        cinemaId: 'the-space',
        type: 'evento',
        badge: 'Back on the Big Screen',
        validity: 'Iniziativa classici sul grande schermo',
        dates: Object.keys(showtimesByDate),
        description: `${cleanDisplayTitle(f.filmTitle)} torna al cinema per l'iniziativa Back on the Big Screen`,
        url: 'https://www.thespacecinema.it/iniziative/back-on-the-big-screen',
      });
    }
    if (attrNames.has('EXTRA')) {
      events.push({
        cinemaId: 'the-space',
        type: 'evento',
        badge: 'Evento Extra',
        validity: 'Rassegna speciale The Space Extra',
        dates: Object.keys(showtimesByDate),
        description: `${cleanDisplayTitle(f.filmTitle)} — Rassegna Extra The Space`,
        url: f.filmUrl || OFFICIAL_CINEMA_URLS['the-space'],
      });
    }
    if (attrNames.has('CINEMAPARK')) {
      events.push({
        cinemaId: 'the-space',
        type: 'promo',
        badge: 'CinemaPark Famiglie',
        validity: 'Tariffa speciale per famiglie',
        dates: Object.keys(showtimesByDate),
        description: 'Film per famiglie aderente alla tariffa CinemaPark',
        url: f.filmUrl || OFFICIAL_CINEMA_URLS['the-space'],
      });
    }
    if (hasLive) {
      events.push({
        cinemaId: 'the-space',
        type: 'evento',
        badge: 'Diretta Live',
        validity: 'Proiezione evento in diretta',
        dates: Object.keys(showtimesByDate),
        description: `${cleanDisplayTitle(f.filmTitle)} — Evento in diretta`,
        url: f.filmUrl || OFFICIAL_CINEMA_URLS['the-space'],
      });
    }
    if (midnightDates.size > 0) {
      events.push({
        cinemaId: 'the-space',
        type: 'evento',
        badge: 'Anteprima Mezzanotte',
        validity: midnightTimes.join(', '),
        dates: [...midnightDates],
        description: `${cleanDisplayTitle(f.filmTitle)} — Proiezione speciale dopo la mezzanotte`,
        url: f.filmUrl || OFFICIAL_CINEMA_URLS['the-space'],
      });
    }

    const filmFullKey = normalizeTitleKey(f.filmTitle);
    const filmHasPartOrNumber = /\b(parte\s+\w+|\d+|ii|iii|iv)\b/i.test(filmFullKey);
    const filmMainKey = splitMainAndSubtitle(f.filmTitle).main;
    for (const np of newsPromos) {
      const npHasPartOrNumber = /\b(parte\s+\w+|\d+|ii|iii|iv)\b/i.test(np.filmKey);
      const exactMatch = np.filmKey === filmFullKey;
      const safePrefixMatch =
        !filmHasPartOrNumber &&
        !npHasPartOrNumber &&
        filmMainKey.length >= 5 &&
        (np.filmKey === filmMainKey ||
          np.filmKey.startsWith(filmMainKey + ' ') ||
          filmFullKey.startsWith(np.filmKey + ' '));
      if (exactMatch || safePrefixMatch) {
        events.push({
          cinemaId: np.cinemaId,
          type: np.type,
          badge: np.badge,
          validity: np.validity,
          dates: np.dates,
          description: np.description,
          url: np.url,
        });
      }
    }

    const todayISO = [...dateSet].sort()[0] || getRomeTodayISO();
    const minPlausibleRelease = addDaysISO(todayISO, -240);
    const rawRelease = typeof f.releaseDate === 'string' ? f.releaseDate.slice(0, 10) : '';
    const releaseDate =
      /^\d{4}-\d{2}-\d{2}$/.test(rawRelease) && rawRelease >= minPlausibleRelease ? rawRelease : null;

    results.push({
      cinemaId: 'the-space',
      rawTitle: f.filmTitle,
      poster: f.posterImageSrc || '',
      url: f.filmUrl || OFFICIAL_CINEMA_URLS['the-space'],
      durationMinutes: f.runningTime && !f.isDurationUnknown ? Number(f.runningTime) : null,
      releaseDate,
      genres: (f.genres || []).map(capitalizeGenre).filter(Boolean),
      synopsis: (f.synopsisShort || '').replace(/\s+/g, ' ').trim().slice(0, 360),
      events,
      showtimesByDate,
    });
  }
  return results;
}

async function scrapeTheSpaceFetch(allowedDates) {
  const todayISO = allowedDates[0];
  const dateSet = new Set(allowedDates);

  let warmCookies = [];
  try {
    const warmRes = await fetchWithRetry('https://www.thespacecinema.it/cinema/montesilvano/al-cinema');
    if (warmRes.headers.getSetCookie) warmCookies = warmRes.headers.getSetCookie();
  } catch {
    // ignore
  }

  const authRes = await fetchWithRetry('https://www.thespacecinema.it/api/microservice/auth/token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Origin: 'https://www.thespacecinema.it',
      Referer: 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      ...(warmCookies.length ? { Cookie: mergeCookies(warmCookies) } : {}),
    },
  });
  if (!authRes.ok) throw new Error(`The Space auth failed: HTTP ${authRes.status}`);

  const setCookies = authRes.headers.getSetCookie ? authRes.headers.getSetCookie() : [];
  const cookieHeader = mergeCookies(warmCookies, setCookies);
  if (!cookieHeader) throw new Error('The Space auth did not return session cookies');

  const [filmsRes, newsPromos] = await Promise.all([
    fetchWithRetry('https://www.thespacecinema.it/api/microservice/showings/cinemas/1026/films', {
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        Referer: 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
      },
    }),
    fetchTheSpacePromos(todayISO, dateSet, cookieHeader),
  ]);

  if (!filmsRes.ok) throw new Error(`The Space films failed: HTTP ${filmsRes.status}`);
  const filmsJson = await filmsRes.json();

  return buildTheSpaceEntriesFromJson(filmsJson, newsPromos, dateSet);
}

async function scrapeTheSpaceBrowser(allowedDates) {
  const todayISO = allowedDates[0];
  const dateSet = new Set(allowedDates);
  const { browser, context } = await launchBrowserContext();

  try {
    const page = await context.newPage();
    await page.goto('https://www.thespacecinema.it/cinema/montesilvano/al-cinema', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page
      .waitForFunction(
        () => !document.title.includes('Just a moment') && Boolean(document.getElementById('__NEXT_DATA__')),
        { timeout: 8000 }
      )
      .catch(() => {});
    await page.waitForTimeout(1000);

    const payload = await page.evaluate(async () => {
      const auth = await fetch('/api/microservice/auth/token', {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      });
      if (!auth.ok) return { error: `auth ${auth.status}` };
      const films = await fetch('/api/microservice/showings/cinemas/1026/films', {
        credentials: 'include',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      });
      if (!films.ok) return { error: `films ${films.status}` };
      const filmsJson = await films.json();
      let ncHtml = '';
      try {
        const nc = await fetch('/notizie-concorsi', { credentials: 'include' });
        if (nc.ok) ncHtml = await nc.text();
      } catch {
        // ignore
      }
      return { filmsJson, ncHtml };
    });

    if (payload.error || !payload.filmsJson?.result?.length) {
      throw new Error(payload.error || 'Empty filmsJson in browser');
    }

    const newsPromos = [];
    if (payload.ncHtml) {
      const ndMatch = payload.ncHtml.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (ndMatch) {
        try {
          const nd = JSON.parse(ndMatch[1]);
          const articles = collectTheSpaceArticles(nd).filter((a) =>
            /^(gadget|menù|menu|dune:|saluti)/i.test(a.title)
          );
          const articleHtmls = await page.evaluate(async (hrefs) => {
            const out = {};
            for (const h of hrefs) {
              try {
                const r = await fetch(h, { credentials: 'include' });
                if (r.ok) out[h] = await r.text();
              } catch {
                // ignore
              }
            }
            return out;
          }, articles.map((a) => a.href));

          for (const art of articles) {
            const html = articleHtmls[art.href];
            if (html) {
              newsPromos.push(
                ...parseTheSpaceArticleHtml(
                  `https://www.thespacecinema.it${art.href}`,
                  art.title,
                  html,
                  todayISO,
                  dateSet
                )
              );
            }
          }
        } catch {
          // ignore
        }
      }
    }

    return buildTheSpaceEntriesFromJson(payload.filmsJson, newsPromos, dateSet);
  } finally {
    await browser.close();
  }
}

async function scrapeTheSpaceMontesilvano(allowedDates) {
  console.log('Scraping The Space Cinema (Montesilvano)...');
  try {
    const entries = await scrapeTheSpaceFetch(allowedDates);
    if (entries.length > 0) return entries;
  } catch (err) {
    console.warn(`[the-space] fetch diretto fallito (${err.message}), provo browser headless...`);
  }
  return scrapeTheSpaceBrowser(allowedDates);
}

// ============================================================================
// 4. FALLBACK AGGREGATORI ITALIANI (ComingSoon.it + MYmovies.it)
//    Nota: i link di prenotazione puntano SEMPRE ai siti ufficiali richiesti.
// ============================================================================

const COMINGSOON_URLS = {
  arca: 'https://www.comingsoon.it/cinema/pescara/multiplex-arca-spoltore/4757/',
  'uci-megalo': 'https://www.comingsoon.it/cinema/chieti/uci-megalo/4739/',
  'the-space': 'https://www.comingsoon.it/cinema/pescara/the-space-cinema-montesilvano/8/',
  'movieplex-aquila': 'https://www.comingsoon.it/cinema/l-aquila/movieplex/4624/',
};

const MYMOVIES_CONFIG = {
  'uci-megalo': {
    url: 'https://www.mymovies.it/cinema/chieti/21416/',
    mappaPrefix: 'mappa_21416_',
  },
  'the-space': {
    url: 'https://www.mymovies.it/cinema/pescara/5680/',
    mappaPrefix: 'mappa_5680_',
  },
};

function parseComingSoonFormatLabel(rawLabel) {
  const s = (rawLabel || '').trim();
  const tags = [];
  if (/\bO\.?V\.?\b|\bV\.?O\.?\b|lingua originale/i.test(s)) tags.push('Lingua orig.');
  let format = '2D';
  if (/isens|isense/i.test(s)) format = 'iSense';
  else if (/\bimax\b/i.test(s)) format = 'IMAX';
  else if (/\b3d\b/i.test(s)) format = '3D';
  return { format, tags };
}

async function scrapeComingSoonFallback(cinemaId, allowedDates) {
  const todayISO = allowedDates[0];
  const dateSet = new Set(allowedDates);
  const url = COMINGSOON_URLS[cinemaId];
  if (!url) return [];
  const html = await fetchText(url);
  const $ = cheerio.load(html);
  const results = [];
  const officialUrl = OFFICIAL_CINEMA_URLS[cinemaId] || url;

  const filmCards = [];
  $('.header-scheda').each((_, el) => {
    const $el = $(el);
    const rawTitle = $el.find('.tit_olo').first().text().replace(/\s+/g, ' ').trim();
    if (!rawTitle) return;

    const poster = $el.find('.immagine img').first().attr('src') || '';
    const genreRaw = $el.find('.meta .p:contains("Genere") span').text().trim();
    const genres = genreRaw
      ? genreRaw.split(/[,/]/).map(capitalizeGenre).filter(Boolean)
      : [];
    const durMatch = $el.find('.meta .p:contains("Durata") span').text().match(/(\d{2,3})/);
    const durationMinutes = durMatch ? Number(durMatch[1]) : null;
    const releaseDate = parseItalianDateDDMMYYYY(
      $el.find('.meta .p:contains("Uscita")').text()
    );
    const ticketHref = $el.find('a[href*="/ticket/"]').attr('href') || '';

    const todayTimes = [];
    $el.find('.cs-btn.sala .row-between span:last-child').each((__, s) => {
      const txt = $(s).text().replace(/\s+/g, ' ').trim();
      const tm = txt.match(/(\d{2})[.:](\d{2})/);
      if (!tm) return;
      const time = `${tm[1]}:${tm[2]}`;
      const priceM = txt.match(/([\d,]+\s*€)/);
      if (!todayTimes.some((x) => x.time === time)) {
        todayTimes.push({
          time,
          format: '2D',
          ...(priceM ? { price: priceM[1].replace(/\s+/g, '') } : {}),
          bookingUrl: officialUrl,
        });
      }
    });

    filmCards.push({
      rawTitle,
      poster,
      genres,
      durationMinutes,
      releaseDate,
      ticketHref,
      todayTimes,
    });
  });

  // Fetch multi-day /ticket/?idf=... pages in parallel to get all upcoming days + direct checkout URLs
  await mapConcurrent(filmCards, 4, async (card) => {
    const showtimesByDate = {};
    if (card.ticketHref) {
      try {
        const tHtml = await fetchText(`https://www.comingsoon.it${card.ticketHref}`);
        const $t = cheerio.load(tHtml);

        $t('h3.c.mbl').each((_, hEl) => {
          const $h = $t(hEl);
          const formatHeader = $h.prev().text().replace(/\s+/g, ' ').trim();
          const { format, tags } = parseComingSoonFormatLabel(formatHeader);

          // Collect .media blocks belonging to this format section until the next h3.c.mbl
          let $cur = $h.next();
          while ($cur.length > 0 && !$cur.is('h3.c.mbl')) {
            const $medias = $cur.is('.media') ? $cur : $cur.find('.media');
            $medias.each((__, mEl) => {
              const $m = $t(mEl);
              const dayNum = $m.find('.calendar-icon .day').text().trim();
              const monthStr = $m.find('.calendar-icon .month').text().trim();
              const isoDate = resolveItalianDayMonthToISO(dayNum, monthStr, todayISO);
              if (!isoDate || !dateSet.has(isoDate)) return;

              $m.find('button[data-url]').each((___, bEl) => {
                const $b = $t(bEl);
                const time = $b.text().trim();
                if (!/^\d{2}:\d{2}$/.test(time)) return;
                let dataUrl = ($b.attr('data-url') || '').replace(/[?&]SC_CMP=[^&]+/, '');
                // Never redirect UCI Megalò to Webtic; always use official UCI / The Space / 18tickets URLs
                const fallbackOfficialUrl =
                  cinemaId === 'uci-megalo'
                    ? `https://ucicinemas.it/cinema/uci-cinemas-megalo?day=${isoDate}`
                    : officialUrl;
                const bookingUrl =
                  dataUrl && /thespacecinema\.it|ucicinemas\.it|18tickets\.it|movieplex\.it/i.test(dataUrl)
                    ? dataUrl
                    : fallbackOfficialUrl;

                if (!showtimesByDate[isoDate]) showtimesByDate[isoDate] = [];
                if (!showtimesByDate[isoDate].some((x) => x.time === time && x.format === format)) {
                  showtimesByDate[isoDate].push({
                    time,
                    format,
                    ...(tags.length ? { tags } : {}),
                    bookingUrl,
                  });
                }
              });
            });
            $cur = $cur.next();
          }
        });
      } catch {
        // Fallback to todayTimes from cinema main page
      }
    }

    if (Object.keys(showtimesByDate).length === 0 && card.todayTimes.length > 0) {
      showtimesByDate[todayISO] = card.todayTimes;
    }

    if (Object.keys(showtimesByDate).length > 0) {
      results.push({
        cinemaId,
        rawTitle: card.rawTitle,
        poster: card.poster,
        url: officialUrl,
        durationMinutes: card.durationMinutes,
        releaseDate: card.releaseDate || null,
        genres: card.genres,
        synopsis: '',
        events: [],
        showtimesByDate,
      });
    }
  });

  return results;
}

async function scrapeMymoviesFallback(cinemaId, todayISO) {
  const cfg = MYMOVIES_CONFIG[cinemaId];
  if (!cfg) return [];
  const html = await fetchText(cfg.url);
  const $ = cheerio.load(html);
  const results = [];
  const officialUrl = OFFICIAL_CINEMA_URLS[cinemaId];

  $(`[id^="${cfg.mappaPrefix}"]`).each((_, el) => {
    const $mappa = $(el);
    const $card = $mappa.closest('.mm-white.mm-padding-8');
    const $titleLink = $card.find('.schedine-titolo a').first();
    const rawTitle = ($titleLink.attr('title') || $titleLink.text()).replace(/\s+/g, ' ').trim();
    if (!rawTitle) return;

    const times = [];
    $mappa
      .next('.orari-dettaglio')
      .find('.mm-weight-700')
      .each((__, tEl) => {
        const t = $(tEl).text().trim();
        if (/^\d{2}:\d{2}$/.test(t) && !times.some((x) => x.time === t)) {
          times.push({
            time: t,
            format: '2D',
            bookingUrl: officialUrl,
          });
        }
      });

    if (!times.length) return;

    const genres = [];
    $card.find('.schedine-lancio a[title^="Film "]').each((__, gEl) => {
      const href = $(gEl).attr('href') || '';
      if (href.includes('?country=')) return;
      const g = capitalizeGenre($(gEl).text());
      if (g && genres.length < 3) genres.push(g);
    });

    const durMatch = $card
      .find('.schedine-lancio strong')
      .text()
      .match(/Durata\s+(\d{2,3})\s+Minuti/i);
    const durationMinutes = durMatch ? Number(durMatch[1]) : null;
    const poster = $card.prevAll('.poster-schedina-div').first().find('img').attr('src') || '';

    results.push({
      cinemaId,
      rawTitle,
      poster,
      url: officialUrl,
      durationMinutes,
      genres,
      synopsis: '',
      events: [],
      showtimesByDate: { [todayISO]: times },
    });
  });

  return results;
}

// ============================================================================
// 5. PRESERVE PREVIOUS DATA & EARLIER TODAY SHOWTIMES PROTECTION
// ============================================================================

async function loadPreviousJson(outPath) {
  try {
    const raw = await fs.readFile(outPath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.films) ? parsed : null;
  } catch {
    return null;
  }
}

function extractPreviousEntriesForCinema(prevData, cinemaId, allowedDates, opts = {}) {
  if (!prevData?.films) return [];
  const { minDate = null, onlyTodayBeforeTime = null, todayISO = null } = opts;
  const dateSet = new Set(allowedDates);
  const entries = [];

  for (const film of prevData.films) {
    const showtimesByDate = {};
    for (const [d, byCinema] of Object.entries(film.showtimesByDate || {})) {
      if (!dateSet.has(d)) continue;
      if (minDate && d < minDate) continue;
      const slots = byCinema?.[cinemaId];
      if (!Array.isArray(slots) || slots.length === 0) continue;
      const sanitizedSlots =
        cinemaId === 'uci-megalo'
          ? slots.map((s) =>
              /webtic\.it/i.test(s.bookingUrl || '')
                ? { ...s, bookingUrl: `https://ucicinemas.it/cinema/uci-cinemas-megalo?day=${d}` }
                : s
            )
          : slots;

      if (onlyTodayBeforeTime && todayISO) {
        if (d !== todayISO) continue;
        const pastSlots = sanitizedSlots.filter(
          (s) => s.time >= '05:00' && s.time < onlyTodayBeforeTime
        );
        if (pastSlots.length > 0) showtimesByDate[d] = pastSlots;
      } else {
        showtimesByDate[d] = sanitizedSlots;
      }
    }
    if (Object.keys(showtimesByDate).length === 0) continue;

    const cinemaEvents = (film.events || []).filter((ev) => ev.cinemaId === cinemaId);
    entries.push({
      cinemaId,
      rawTitle: film.title,
      poster: film.poster || '',
      url: OFFICIAL_CINEMA_URLS[cinemaId] || '',
      durationMinutes: film.durationMinutes || null,
      releaseDate: film.releaseDate || null,
      genres: [...(film.genres || [])],
      synopsis: film.synopsis || '',
      events: cinemaEvents,
      showtimesByDate,
    });
  }

  return entries;
}

// ============================================================================
// MERGE & DEDUPLICATE
// ============================================================================

function ensureTitleKeys(obj, rawTitle) {
  const fullKey = normalizeTitleKey(rawTitle);
  const noTheKey = fullKey.replace(/^the\s+/, '');
  const tokenKey = normalizeTokenKey(rawTitle);
  const { main: mainKey } = splitMainAndSubtitle(rawTitle);
  if (!obj._keys) obj._keys = new Set();
  if (!obj._tokenKeys) obj._tokenKeys = new Set();
  if (!obj._mainKeys) obj._mainKeys = new Set();
  obj._keys.add(fullKey);
  obj._keys.add(noTheKey);
  if (tokenKey) obj._tokenKeys.add(tokenKey);
  if (mainKey) obj._mainKeys.add(mainKey);
  return obj;
}

function findMatchingFilm(mergedList, rawTitle) {
  const fullKey = normalizeTitleKey(rawTitle);
  const tokenKey = normalizeTokenKey(rawTitle);
  const { main: mainKey, sub: subKey } = splitMainAndSubtitle(rawTitle);
  const noTheKey = fullKey.replace(/^the\s+/, '');

  for (const film of mergedList) {
    if (film._keys.has(fullKey) || film._keys.has(noTheKey)) return film;
  }

  if (tokenKey.length >= 6) {
    for (const film of mergedList) {
      if (film._tokenKeys.has(tokenKey)) return film;
    }
  }

  if (mainKey.length >= 5) {
    for (const film of mergedList) {
      if (subKey && film._keys.has(mainKey)) return film;
      if (!subKey && film._mainKeys.has(mainKey)) return film;
    }
  }

  return null;
}

function mergeFallbackWithPrevious(fallbackEntries, prevData, cinemaId, allowedDates, todayISO) {
  const prevEntries = extractPreviousEntriesForCinema(prevData, cinemaId, allowedDates, {
    minDate: todayISO,
  });
  if (prevEntries.length === 0) return { entries: fallbackEntries, restored: 0 };

  const allowedDateSet = new Set(allowedDates);
  const indexed = fallbackEntries.map((entry) =>
    ensureTitleKeys(
      {
        ...entry,
        events: [...(entry.events || [])],
        showtimesByDate: { ...(entry.showtimesByDate || {}) },
      },
      entry.rawTitle
    )
  );
  let restored = 0;

  for (const prevEntry of prevEntries) {
    const validEvents = (prevEntry.events || []).filter(
      (ev) => !ev.dates?.length || ev.dates.some((d) => allowedDateSet.has(d))
    );
    const match = findMatchingFilm(indexed, prevEntry.rawTitle);

    if (!match) {
      indexed.push(ensureTitleKeys({ ...prevEntry, events: validEvents }, prevEntry.rawTitle));
      restored++;
      continue;
    }

    // Fallback aggregators miss metadata, events/promos, and extra release days
    if (!match.poster && prevEntry.poster) match.poster = prevEntry.poster;
    if (!match.durationMinutes && prevEntry.durationMinutes) {
      match.durationMinutes = prevEntry.durationMinutes;
    }
    if (!match.releaseDate && prevEntry.releaseDate) {
      match.releaseDate = prevEntry.releaseDate;
    }
    if ((!match.genres || match.genres.length === 0) && prevEntry.genres?.length) {
      match.genres = [...prevEntry.genres];
    }
    if (!match.synopsis && prevEntry.synopsis) match.synopsis = prevEntry.synopsis;

    let restoredForFilm = false;
    for (const ev of validEvents) {
      const dup = match.events.some(
        (e) => e.cinemaId === ev.cinemaId && e.badge === ev.badge && e.validity === ev.validity
      );
      if (!dup) {
        match.events.push(ev);
        restoredForFilm = true;
      }
    }

    for (const [date, slots] of Object.entries(prevEntry.showtimesByDate || {})) {
      if (!slots?.length) continue;
      if (!match.showtimesByDate[date]?.length) {
        match.showtimesByDate[date] = slots;
        restoredForFilm = true;
        continue;
      }

      // Preserve slot-level language/special tags (e.g. Lingua orig.) and official checkout links
      // that aggregator fallbacks like ComingSoon strip out
      const fallbackSlots = match.showtimesByDate[date];
      for (let i = 0; i < fallbackSlots.length; i++) {
        const fbSlot = fallbackSlots[i];
        const prevSlot = slots.find((p) => p.time === fbSlot.time);
        if (!prevSlot) continue;

        const mergedTags = [...(fbSlot.tags || [])];
        for (const t of prevSlot.tags || []) {
          const norm = t === 'V.O.' ? 'Lingua orig.' : t;
          if (!mergedTags.includes(norm)) {
            mergedTags.push(norm);
            restoredForFilm = true;
          }
        }
        const richerFormat =
          fbSlot.format === '2D' && prevSlot.format && prevSlot.format !== '2D'
            ? prevSlot.format
            : fbSlot.format;
        const isGenericUciUrl =
          cinemaId === 'uci-megalo' &&
          (!fbSlot.bookingUrl ||
            fbSlot.bookingUrl.includes('?day=') ||
            fbSlot.bookingUrl === OFFICIAL_CINEMA_URLS['uci-megalo']);
        const betterUrl =
          isGenericUciUrl && prevSlot.bookingUrl && /ucicinemas\.it\/movies\//i.test(prevSlot.bookingUrl)
            ? prevSlot.bookingUrl
            : fbSlot.bookingUrl;

        fallbackSlots[i] = {
          ...fbSlot,
          format: richerFormat,
          ...(mergedTags.length ? { tags: mergedTags } : {}),
          bookingUrl: betterUrl,
        };
      }
    }
    if (restoredForFilm) restored++;
  }

  return {
    entries: indexed.map(({ _keys, _tokenKeys, _mainKeys, ...clean }) => clean),
    restored,
  };
}

function preferBetterTitle(currentTitle, candidateTitle) {
  if (!candidateTitle) return currentTitle;
  const curIsAllCaps = currentTitle === currentTitle.toUpperCase();
  const candIsAllCaps = candidateTitle === candidateTitle.toUpperCase();
  if (curIsAllCaps && !candIsAllCaps) return candidateTitle;
  const hasProperAccent = /[àèéìòóù]/i;
  if (!hasProperAccent.test(currentTitle) && hasProperAccent.test(candidateTitle)) {
    return candidateTitle;
  }
  return currentTitle;
}

function mergeCinemaData(cinemaEntries, allowedDates) {
  const merged = [];

  for (const item of cinemaEntries) {
    const displayTitle = cleanDisplayTitle(item.rawTitle);

    let film = findMatchingFilm(merged, item.rawTitle);
    if (!film) {
      film = ensureTitleKeys(
        {
          id: slugifyId(displayTitle || normalizeTitleKey(item.rawTitle)),
          title: displayTitle,
          poster: item.poster || '',
          durationMinutes: item.durationMinutes || null,
          releaseDate: item.releaseDate || null,
          genres: [...item.genres],
          synopsis: item.synopsis || '',
          isEvent: false,
          events: [],
          showtimesByDate: {},
        },
        item.rawTitle
      );
      merged.push(film);
    } else {
      ensureTitleKeys(film, item.rawTitle);

      film.title = preferBetterTitle(film.title, displayTitle);
      if (!film.poster && item.poster) film.poster = item.poster;
      if (!film.durationMinutes && item.durationMinutes) film.durationMinutes = item.durationMinutes;
      if (!film.releaseDate && item.releaseDate) film.releaseDate = item.releaseDate;
      if (!film.synopsis && item.synopsis) film.synopsis = item.synopsis;
      for (const g of item.genres) {
        if (!film.genres.some((eg) => eg.toLowerCase() === g.toLowerCase())) {
          film.genres.push(g);
        }
      }
    }

    for (const ev of item.events) {
      if (
        !film.events.some(
          (e) =>
            e.cinemaId === ev.cinemaId &&
            e.badge === ev.badge &&
            e.validity === ev.validity
        )
      ) {
        film.events.push(ev);
      }
    }

    for (const [date, times] of Object.entries(item.showtimesByDate)) {
      if (!allowedDates.includes(date)) continue;
      if (!film.showtimesByDate[date]) film.showtimesByDate[date] = {};
      if (!film.showtimesByDate[date][item.cinemaId]) film.showtimesByDate[date][item.cinemaId] = [];

      for (const st of times) {
        const list = film.showtimesByDate[date][item.cinemaId];
        const existingIdx = list.findIndex((x) => x.time === st.time && x.format === st.format);
        if (existingIdx === -1) {
          list.push(st);
        } else if (
          st.bookingUrl &&
          st.bookingUrl.length > (list[existingIdx].bookingUrl || '').length
        ) {
          // Prefer more specific showtime link (e.g. direct session/18tickets UUID link)
          list[existingIdx] = st;
        }
      }
      film.showtimesByDate[date][item.cinemaId].sort((a, b) => a.time.localeCompare(b.time));
    }
  }

  const finalized = merged
    .filter((f) => Object.keys(f.showtimesByDate).length > 0)
    .map(({ _keys, _tokenKeys, _mainKeys, ...rest }) => {
      rest.isEvent = rest.events.length > 0;
      return rest;
    });

  const today = allowedDates[0];
  finalized.sort((a, b) => {
    const aToday = a.showtimesByDate[today] ? Object.keys(a.showtimesByDate[today]).length : 0;
    const bToday = b.showtimesByDate[today] ? Object.keys(b.showtimesByDate[today]).length : 0;
    if (bToday !== aToday) return bToday - aToday;
    const aCinemas = new Set(Object.values(a.showtimesByDate).flatMap((d) => Object.keys(d))).size;
    const bCinemas = new Set(Object.values(b.showtimesByDate).flatMap((d) => Object.keys(d))).size;
    if (bCinemas !== aCinemas) return bCinemas - aCinemas;
    return a.title.localeCompare(b.title, 'it');
  });

  return finalized;
}

// ============================================================================
// MAIN
// ============================================================================

async function scrapeCinemaWithFallbacks(cinemaId, primaryFn, allowedDates, prevData, currentRomeTime) {
  const todayISO = allowedDates[0];
  let entries = [];
  let source = 'official';

  try {
    entries = await primaryFn(allowedDates);
  } catch (err) {
    console.warn(`[${cinemaId}] Fonte ufficiale fallita (${err.message}). Provo fallback aggregatori...`);
  }

  if (entries.length === 0) {
    try {
      const csEntries = await scrapeComingSoonFallback(cinemaId, allowedDates);
      if (csEntries.length > 0) {
        entries = csEntries;
        const multiDayCount = new Set(
          csEntries.flatMap((e) => Object.keys(e.showtimesByDate || {}))
        ).size;
        source = multiDayCount > 1 ? 'fallback-comingsoon-multiday' : 'fallback-comingsoon';
      }
    } catch (err) {
      console.warn(`[${cinemaId}] Fallback ComingSoon fallito (${err.message}).`);
    }
  }

  if (entries.length === 0) {
    try {
      const mymEntries = await scrapeMymoviesFallback(cinemaId, todayISO);
      if (mymEntries.length > 0) {
        entries = mymEntries;
        source = 'fallback-mymovies';
      }
    } catch (err) {
      console.warn(`[${cinemaId}] Fallback MYmovies fallito (${err.message}).`);
    }
  }

  // When using fallback aggregators (e.g. datacenter IP blocked), merge missing future films,
  // extra days, events/promos, and metadata from previous official data in programmazione.json
  if (entries.length > 0 && source !== 'official' && prevData) {
    const mergedPrev = mergeFallbackWithPrevious(
      entries,
      prevData,
      cinemaId,
      allowedDates,
      todayISO
    );
    entries = mergedPrev.entries;
    if (mergedPrev.restored > 0) {
      source += `+merged-prev(${mergedPrev.restored})`;
    }
  }

  // Preserve earlier today's showtimes (time < currentRomeTime) so mid-day/evening runs don't delete morning/afternoon shows
  if (entries.length > 0 && prevData) {
    const earlierToday = extractPreviousEntriesForCinema(prevData, cinemaId, allowedDates, {
      onlyTodayBeforeTime: currentRomeTime,
      todayISO,
    });
    if (earlierToday.length > 0) {
      entries = [...entries, ...earlierToday];
    }
  }

  // Ultimate protection: if all sources returned 0 films, keep all valid previous data for this cinema
  if (entries.length === 0 && prevData) {
    const prevEntries = extractPreviousEntriesForCinema(prevData, cinemaId, allowedDates);
    if (prevEntries.length > 0) {
      entries = prevEntries;
      source = 'preserved-previous';
      console.warn(
        `[${cinemaId}] 0 film estratti da tutte le fonti: mantengo ${prevEntries.length} film precedenti da programmazione.json`
      );
    }
  }

  return { cinemaId, entries, source };
}

async function enrichFilmDatesFromComingSoonAndHistory(films, prevData, todayISO) {
  // Fetch Italian theatrical release dates ("Uscita al cinema") from ComingSoon pages
  // when missing (e.g. Arca-only films) or correcting CMS year typos (e.g. 2026 vs 2027)
  const csByKey = [];
  try {
    const htmls = await Promise.all(
      Object.values(COMINGSOON_URLS).map((u) => fetchText(u).catch(() => ''))
    );
    for (const html of htmls) {
      if (!html) continue;
      const $ = cheerio.load(html);
      $('.header-scheda').each((_, el) => {
        const $el = $(el);
        const rawTitle = $el.find('.tit_olo').first().text().replace(/\s+/g, ' ').trim();
        const rel = parseItalianDateDDMMYYYY($el.find('.meta .p:contains("Uscita")').text());
        if (rawTitle && rel) {
          csByKey.push(ensureTitleKeys({ rawTitle, releaseDate: rel }, rawTitle));
        }
      });
    }
  } catch {
    // optional enrichment
  }

  const prevIndexed = (prevData?.films || []).map((pf) => ensureTitleKeys({ ...pf }, pf.title));

  for (const film of films) {
    const prevFilm = findMatchingFilm(prevIndexed, film.title);
    if (!film.releaseDate && prevFilm?.releaseDate) {
      film.releaseDate = prevFilm.releaseDate;
    }

    const csMatch = findMatchingFilm(csByKey, film.title);
    if (csMatch?.releaseDate) {
      // ComingSoon reports the official Italian release date accurately
      if (!film.releaseDate || csMatch.releaseDate > film.releaseDate) {
        film.releaseDate = csMatch.releaseDate;
      }
    }

    const earliestShow = Object.keys(film.showtimesByDate || {}).sort()[0] || todayISO;
    const minPlausible = addDaysISO(todayISO, -240);
    const fallbackSeen =
      film.releaseDate && film.releaseDate >= minPlausible ? film.releaseDate : earliestShow;
    film.firstSeenDate = prevFilm?.firstSeenDate || fallbackSeen;
  }
}

async function main() {
  const todayISO = getRomeTodayISO();
  const currentRomeTime = getRomeTimeHHMM();
  const allowedDates = Array.from({ length: DAYS_WINDOW }, (_, i) => addDaysISO(todayISO, i));
  const outPath = path.resolve(process.cwd(), 'public', 'programmazione.json');
  const prevData = await loadPreviousJson(outPath);

  const results = await Promise.all([
    scrapeCinemaWithFallbacks('arca', scrapeArca18Tickets, allowedDates, prevData, currentRomeTime),
    scrapeCinemaWithFallbacks('uci-megalo', scrapeUciMegalo, allowedDates, prevData, currentRomeTime),
    scrapeCinemaWithFallbacks(
      'the-space',
      scrapeTheSpaceMontesilvano,
      allowedDates,
      prevData,
      currentRomeTime
    ),
    scrapeCinemaWithFallbacks(
      'movieplex-aquila',
      scrapeMovieplexAquila18Tickets,
      allowedDates,
      prevData,
      currentRomeTime
    ),
  ]);

  const allEntries = [];
  const summary = {};
  for (const r of results) {
    allEntries.push(...r.entries);
    summary[r.cinemaId] = { source: r.source };
  }

  const films = mergeCinemaData(allEntries, allowedDates);

  if (films.length === 0) {
    console.error('ERRORE: Nessun film estratto da nessun cinema. Salvataggio annullato.');
    process.exit(1);
  }

  await enrichFilmDatesFromComingSoonAndHistory(films, prevData, todayISO);

  for (const c of CINEMAS) {
    const count = films.filter((f) =>
      Object.values(f.showtimesByDate).some((d) => (d[c.id]?.length || 0) > 0)
    ).length;
    summary[c.id].films = count;
  }

  const activeDates = allowedDates
    .filter((d) => films.some((f) => Boolean(f.showtimesByDate[d])))
    .map((d) => formatDateMeta(d, todayISO));

  const output = {
    generatedAt: new Date().toISOString(),
    timezone: TIMEZONE,
    dates: activeDates,
    cinemas: CINEMAS,
    films,
  };

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(output, null, 2), 'utf8');

  const eventsCount = films.filter((f) => f.isEvent).length;
  console.log('\n--- SCRAPING COMPLETATO ---');
  for (const c of CINEMAS) {
    const info = summary[c.id];
    console.log(`- ${c.name} (${c.id}): ${info.films} film [fonte: ${info.source}]`);
  }
  console.log(`Film unificati totali: ${films.length} (di cui ${eventsCount} con eventi/promo)`);
  console.log(
    `Giorni coperti (${activeDates.length}): ${activeDates.map((d) => `${d.label} (${d.date})`).join(', ')}`
  );
  console.log(`Salvato in: ${outPath}`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
