import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';

const TIMEZONE = 'Europe/Rome';
const DAYS_WINDOW = 8; // Oggi + 7 giorni

const CINEMAS = [
  {
    id: 'arca',
    name: 'Multiplex Arca',
    shortName: 'Arca',
    city: 'Spoltore',
    color: 'blue',
    url: 'https://multicinema.it/Programmazione?cinema=arca',
  },
  {
    id: 'uci-megalo',
    name: 'UCI Cinemas Megalò',
    shortName: 'UCI Megalò',
    city: 'Chieti',
    color: 'yellow',
    url: 'https://ucicinemas.it/cinema/uci-cinemas-megalo',
  },
  {
    id: 'the-space',
    name: 'The Space Cinema',
    shortName: 'The Space',
    city: 'Montesilvano',
    color: 'red',
    url: 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
  },
];

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
};

const IT_MONTHS = {
  gennaio: 1,
  febbraio: 2,
  marzo: 3,
  aprile: 4,
  maggio: 5,
  giugno: 6,
  luglio: 7,
  agosto: 8,
  settembre: 9,
  ottobre: 10,
  novembre: 11,
  dicembre: 12,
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
  // Handle Dec -> Jan or Jan -> Dec boundary cleanly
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

async function fetchWithRetry(url, opts = {}, retries = 2) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { ...DEFAULT_HEADERS, ...opts.headers },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok && i < retries && res.status >= 500) {
        await new Promise((r) => setTimeout(r, 600 * (i + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < retries) await new Promise((r) => setTimeout(r, 600 * (i + 1)));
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

// --- Title normalization & smart deduplication ---

function stripAccents(str) {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function cleanDisplayTitle(title) {
  let t = title
    .replace(/\s+/g, ' ')
    .replace(/\bC\.?A\.?\b/gi, '')
    .replace(/\s*-\s*Lingua originale\b/gi, '')
    .replace(/\s*\(V\.?O\.?\)/gi, '')
    .replace(/\s*\(re-?release\)/gi, '')
    .replace(/^Anteprima:\s*/i, '')
    .replace(/^Una cena al cinema:\s*/i, '')
    .replace(/\s*-\s*Infinity Vision\b/gi, '')
    .replace(/\s+4K\b/gi, '')
    .replace(/\s+3D\b/gi, '')
    .replace(/\s*-\s*\d+(?:°|º|mo|esimo)?\s*Anniversario\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s\-:.]+$/, (m) => (m.includes('!') ? '!' : ''))
    .trim();

  const letters = t.replace(/[^a-zA-ZÀ-ÿ]/g, '');
  if (letters.length > 3 && letters === letters.toUpperCase()) {
    t = t
      .toLowerCase()
      .replace(/(^|\s|['’:-])([a-zà-ÿ])/g, (_, sep, ch) => sep + ch.toUpperCase());
  }
  return t;
}

function normalizeTitleKey(title) {
  let s = stripAccents(title).toLowerCase();
  s = s
    .replace(/^anteprima\s*[:\-]\s*/i, '')
    .replace(/^una cena al cinema\s*[:\-]\s*/i, '')
    .replace(/^evento\s*[:\-]\s*/i, '')
    .replace(/\s*-\s*lingua originale\b/gi, '')
    .replace(/\b(lingua originale|v\.?\s*o\.?|sub\s*ita)\b/gi, '')
    .replace(/\(\s*re-?release\s*\)/gi, '')
    .replace(/\bc\.?\s*a\.?\b/gi, '')
    .replace(/\b(4k|3d|2d|imax|isense)\b/gi, '')
    .replace(/\binfinity vision\b/gi, '')
    .replace(/\b\d+\s*(?:°|º|mo|esimo|o)?\s*anniversario\b/gi, '')
    .replace(/\bthe movie\b/gi, '')
    .replace(/\bspider[\s-]+man\b/gi, 'spiderman')
    .replace(/['’`"“”.,!?;:()\[\]]+/g, ' ')
    .replace(/[-–—/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function normalizeTokenKey(title) {
  const stop = new Set(['e', 'ed', 'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una']);
  return normalizeTitleKey(title)
    .split(' ')
    .filter((w) => w && !stop.has(w))
    .join(' ');
}

function splitMainAndSubtitle(title) {
  const cleaned = stripAccents(cleanDisplayTitle(title)).toLowerCase();
  const match = cleaned.match(/^(.+?)\s*(?::|\s-\s|!\s)\s*(.+)$/);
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

// ============================================================================
// 1. MULTIPLEX ARCA (SPOLTORE) - multicinema.it
// ============================================================================

async function scrapeMultiplexArca(allowedDates) {
  console.log('Scraping Multiplex Arca (Spoltore)...');
  const todayISO = allowedDates[0];
  const dateSet = new Set(allowedDates);

  const dayPages = await mapConcurrent([0, 1, 2, 3, 4, 5, 6], 4, async (g) => {
    const html = await fetchText(`https://multicinema.it/Programmazione?cinema=arca&giornoSettimana=${g}`);
    return { g, html };
  });

  const filmsByScheda = new Map();
  const schedaUrls = new Map();

  for (const { g, html } of dayPages) {
    const $ = cheerio.load(html);
    let isoDate = addDaysISO(todayISO, g);

    const tabLink = $(`a[href*="giornoSettimana=${g}"]`).first().text().trim();
    const dayNumMatch = tabLink.match(/\b(\d{1,2})\b/);
    if (dayNumMatch) {
      const targetDay = Number(dayNumMatch[1]);
      for (let offset = -1; offset <= 10; offset++) {
        const candidate = addDaysISO(todayISO, offset);
        if (Number(candidate.slice(8, 10)) === targetDay) {
          isoDate = candidate;
          break;
        }
      }
    }

    if (!dateSet.has(isoDate)) continue;

    $('#tab-lunedi .item_small').each((_, el) => {
      const $el = $(el);
      const $link = $el.find('h3 a').first();
      const rawTitle = $link.text().replace(/\s+/g, ' ').trim();
      const href = $link.attr('href') || '';
      if (!rawTitle || !href) return;

      const idMatch = href.match(/\/Film\/Scheda\/(\d+)/i);
      const schedaId = idMatch ? idMatch[1] : rawTitle;
      const fullUrl = href.startsWith('http') ? href : `https://multicinema.it${href}`;
      schedaUrls.set(schedaId, fullUrl);

      const poster = $el.find('.programmazione_thumb img').attr('src') || '';
      const times = [];
      $el.find('.tagcloud_orari a').each((__, tEl) => {
        const rawTime = $(tEl).text().trim().replace('.', ':');
        if (/^\d{2}:\d{2}$/.test(rawTime)) {
          times.push(rawTime);
        }
      });

      if (!times.length) return;

      if (!filmsByScheda.has(schedaId)) {
        filmsByScheda.set(schedaId, {
          cinemaId: 'arca',
          schedaId,
          rawTitle,
          poster: poster.startsWith('http') ? poster : poster ? `https://multicinema.it${poster}` : '',
          url: fullUrl,
          durationMinutes: null,
          genres: [],
          synopsis: '',
          events: [],
          showtimesByDate: {},
        });
      }

      const entry = filmsByScheda.get(schedaId);
      const is3D = /\b3D\b/i.test(rawTitle);
      if (!entry.showtimesByDate[isoDate]) entry.showtimesByDate[isoDate] = [];
      for (const time of times) {
        if (!entry.showtimesByDate[isoDate].some((s) => s.time === time)) {
          entry.showtimesByDate[isoDate].push({
            time,
            format: is3D ? '3D' : '2D',
            bookingUrl: fullUrl,
          });
        }
      }
    });
  }

  // Fetch Eventi?cinema=arca for special events/promos with explicit dates
  try {
    const evHtml = await fetchText('https://multicinema.it/Eventi?cinema=arca');
    const $ev = cheerio.load(evHtml);
    $ev('.grid_9 .item_small').each((_, el) => {
      const $el = $ev(el);
      const $link = $el.find('h3 a').first();
      const rawTitle = $link.text().replace(/\s+/g, ' ').trim();
      const href = $link.attr('href') || '';
      if (!rawTitle) return;

      const idMatch = href.match(/\/Film\/Scheda\/(\d+)/i);
      const schedaId = idMatch ? idMatch[1] : null;
      const fullUrl = href.startsWith('http') ? href : `https://multicinema.it${href}`;
      const poster = $el.find('.programmazione_thumb img').attr('src') || '';

      const evDates = [];
      $el.find('a.rassegna_data').each((__, dEl) => {
        const m = $ev(dEl).text().trim().match(/(\d{2})\/(\d{2})\/(\d{4})/);
        if (m) evDates.push(`${m[3]}-${m[2]}-${m[1]}`);
      });

      const evTimes = [];
      $el.find('.tagcloud_orari a').each((__, tEl) => {
        const t = $ev(tEl).text().trim().replace('.', ':');
        if (/^\d{2}:\d{2}$/.test(t)) evTimes.push(t);
      });

      const promoText = $el.find('.bt_acquista').text().replace(/\s+/g, ' ').trim();
      const priceMatch = promoText.match(/INGRESSO:\s*([^-\n]+?)(?:\s*-->|$)/i);

      let badge = 'Evento Speciale';
      if (/anteprima/i.test(rawTitle)) badge = 'Anteprima';
      else if (/cena al cinema/i.test(rawTitle)) badge = 'Una Cena al Cinema';
      else if (/infinity vision/i.test(rawTitle)) badge = 'Infinity Vision';
      else if (/maratona/i.test(rawTitle)) badge = 'Maratona';
      else if (priceMatch) badge = `Evento • Ingresso ${priceMatch[1].trim()}`;

      let entry = schedaId ? filmsByScheda.get(schedaId) : null;
      if (!entry) {
        const key = normalizeTitleKey(rawTitle);
        for (const e of filmsByScheda.values()) {
          if (normalizeTitleKey(e.rawTitle) === key) {
            entry = e;
            break;
          }
        }
      }

      if (!entry && evDates.some((d) => dateSet.has(d)) && evTimes.length) {
        const newId = schedaId || `ev-${slugifyId(rawTitle)}`;
        entry = {
          cinemaId: 'arca',
          schedaId: newId,
          rawTitle,
          poster: poster.startsWith('http') ? poster : '',
          url: fullUrl,
          durationMinutes: null,
          genres: [],
          synopsis: '',
          events: [],
          showtimesByDate: {},
        };
        filmsByScheda.set(newId, entry);
        if (schedaId) schedaUrls.set(schedaId, fullUrl);
      }

      if (entry) {
        const dateLabels = evDates.map(formatShortItDate).join(', ');
        const validityParts = [];
        if (dateLabels) validityParts.push(dateLabels);
        if (evTimes.length && evTimes.length <= 2) validityParts.push(`ore ${evTimes.join(' / ')}`);
        if (priceMatch) validityParts.push(`Ingresso ${priceMatch[1].trim()}`);

        entry.events.push({
          cinemaId: 'arca',
          type: 'evento',
          badge,
          validity: validityParts.join(' • ') || 'Evento speciale in programma',
          dates: evDates.filter((d) => dateSet.has(d)),
          description: rawTitle,
          url: 'https://multicinema.it/Eventi?cinema=arca',
        });

        for (const d of evDates) {
          if (!dateSet.has(d)) continue;
          if (!entry.showtimesByDate[d]) entry.showtimesByDate[d] = [];
          for (const t of evTimes) {
            if (!entry.showtimesByDate[d].some((s) => s.time === t)) {
              entry.showtimesByDate[d].push({
                time: t,
                format: /infinity vision/i.test(rawTitle) ? 'Infinity Vision' : 'Evento',
                tags: [badge],
                bookingUrl: fullUrl,
              });
            }
          }
        }
      }
    });
  } catch (err) {
    console.warn('Warning: failed to fetch Arca Eventi:', err.message);
  }

  // Fetch Film/Scheda details
  const schedaList = [...filmsByScheda.values()].filter((f) => schedaUrls.has(f.schedaId));
  await mapConcurrent(schedaList, 5, async (entry) => {
    try {
      const html = await fetchText(schedaUrls.get(entry.schedaId));
      const $ = cheerio.load(html);
      const bodyText = $('.post_content, .single_post, .grid_9, body').first().text().replace(/\s+/g, ' ');

      const genreMatch = bodyText.match(/Genere:\s*([A-Za-zÀ-ÿ,\s/-]+?)(?=\s+Durata:|\s+Regia:|\s+Cast:|$)/i);
      if (genreMatch) {
        entry.genres = genreMatch[1]
          .split(/[,/]/)
          .map(capitalizeGenre)
          .filter((g) => g && g.length < 30);
      }

      const durMatch = bodyText.match(/Durata:\s*(\d{2,3})\s*(?:'|min)/i);
      if (durMatch) entry.durationMinutes = Number(durMatch[1]);

      const pTexts = [];
      $('.grid_9 p').each((_, p) => {
        const txt = $(p).text().replace(/\s+/g, ' ').trim();
        if (txt.length > 60 && !/cookie|box office|apertura/i.test(txt)) {
          pTexts.push(txt);
        }
      });
      if (pTexts.length) entry.synopsis = pTexts[0].slice(0, 360);

      const bigPoster = $('.single_post img, .post_thumbnail img').first().attr('src');
      if (bigPoster && bigPoster.includes('img-uploads')) {
        entry.poster = bigPoster.startsWith('http') ? bigPoster : `https://multicinema.it${bigPoster}`;
      }
    } catch {
      // ignore
    }
  });

  for (const entry of filmsByScheda.values()) {
    if (!entry.events.length && /(?:anniversario|anteprima|maratona|cena al cinema|infinity vision)/i.test(entry.rawTitle)) {
      const annivMatch = entry.rawTitle.match(/(\d+(?:°|º|mo|esimo)?\s*Anniversario)/i);
      const badge = annivMatch
        ? annivMatch[1]
        : /anteprima/i.test(entry.rawTitle)
          ? 'Anteprima'
          : 'Evento Speciale';
      entry.events.push({
        cinemaId: 'arca',
        type: 'evento',
        badge,
        validity: 'Proiezione speciale in sala',
        dates: Object.keys(entry.showtimesByDate),
        description: entry.rawTitle,
        url: entry.url,
      });
    }
  }

  return [...filmsByScheda.values()];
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
  // e.g. "dal 15 al 20 dicembre"
  const rangeMatch = text.match(/dal\s+(\d{1,2})\s+al\s+(\d{1,2})\s+([a-zà]+)/i);
  if (rangeMatch) {
    const s = resolveItalianDayMonthToISO(rangeMatch[1], rangeMatch[3], todayISO);
    const e = resolveItalianDayMonthToISO(rangeMatch[2], rangeMatch[3], todayISO);
    if (s && e) return expandDateRange(s, e);
  }
  // e.g. "fino al 20 dicembre"
  const untilMatch = text.match(/fino\s+al\s+(\d{1,2})\s+([a-zà]+)/i);
  if (untilMatch) {
    const e = resolveItalianDayMonthToISO(untilMatch[1], untilMatch[2], todayISO);
    if (e) return expandDateRange(todayISO, e);
  }
  // e.g. "15 dicembre:" or "il 15 dicembre"
  const singleMatch = text.match(/\b(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/i);
  if (singleMatch && !/dal\s+\d{1,2}/i.test(text)) {
    const d = resolveItalianDayMonthToISO(singleMatch[1], singleMatch[2], todayISO);
    if (d) return [d];
  }
  return [];
}

async function scrapeUciMegalo(allowedDates) {
  console.log('Scraping UCI Cinemas Megalò (Chieti)...');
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

  const offersByMovieSlug = new Map();
  if (offersHtml) {
    const offersRsc = extractRscText(offersHtml);
    const offersIdx = offersRsc.indexOf('"offers":[');
    if (offersIdx !== -1) {
      const arrJson = extractBalancedJson(offersRsc, offersIdx + '"offers":'.length);
      if (arrJson) {
        try {
          const offers = JSON.parse(arrJson);
          for (const off of offers) {
            if (!off.title) continue;
            const titleClean = decodeHtmlText(off.title);
            const abs = decodeHtmlText(off.abstract || '');
            const cond = decodeHtmlText(off.condensed_abstract || '');
            const textBlob = `${titleClean} ${abs} ${cond}`;

            const isPromoEvent = /poster|omaggio|gadget|maratona|ticket esclusivo|artwork|cosplay|anteprima|menù da collezione/i.test(
              textBlob
            );
            if (!isPromoEvent) continue;

            // Check theatre availability specifically for UCI Megalò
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
            // Skip if explicit dates are all strictly in the past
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
      }
    }
  }

  const dayResults = await mapConcurrent(availableDays, 4, async (day) => {
    const html =
      day === availableDays[0] && baseHtml.includes(`programming-${day}`)
        ? baseHtml
        : await fetchText(`https://ucicinemas.it/cinema/uci-cinemas-megalo?day=${day}`);
    return { day, html };
  });

  const filmsBySlug = new Map();

  for (const { day, html } of dayResults) {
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

  await mapConcurrent([...filmsBySlug.values()], 5, async (entry) => {
    try {
      const html = await fetchText(`https://ucicinemas.it/film/${entry.slug}`);
      const ldMatch = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i);
      if (ldMatch) {
        const ld = JSON.parse(ldMatch[1]);
        const dur = parseIsoDuration(ld.duration);
        if (dur) entry.durationMinutes = dur;
        if (!entry.genres.length && Array.isArray(ld.genre)) {
          entry.genres = ld.genre.map(capitalizeGenre).filter(Boolean);
        }
        if (!entry.poster && ld.image) entry.poster = ld.image;
      }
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

async function fetchTheSpacePromos(todayISO, dateSet) {
  // Discover active promo/gadget/menu articles from /notizie-concorsi AND sitemap
  const candidateUrls = new Map(); // href -> title

  try {
    const ncHtml = await fetchText('https://www.thespacecinema.it/notizie-concorsi');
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

  // Check sitemap for any recent gadget/menu articles not on page 1
  try {
    const smXml = await fetchText('https://www.thespacecinema.it/sitemap.xml');
    for (const m of smXml.matchAll(/<loc>(https:\/\/www\.thespacecinema\.it\/notizie-concorsi\/(?:gadget|menu)-[^<]+)<\/loc>/gi)) {
      if (!candidateUrls.has(m[1])) {
        candidateUrls.set(m[1], '');
      }
    }
  } catch {
    // ignore
  }

  // Only fetch articles for potentially relevant recent promos (skip clearly old ones by fetching top candidates)
  // Actually fetching the ~10 items on /notizie-concorsi + active film matches is very fast
  const urlsToFetch = [...candidateUrls.keys()].filter((u) => {
    const title = candidateUrls.get(u) || '';
    if (title) return true; // all relevant articles from /notizie-concorsi page 1
    // From sitemap, keep only slugs that might relate to current seasonal/Dec films
    return /dune|rocky|shrek|madoka|hexe|avengers|doomsday|scrooge|buddy|hunger|behemoth|corsetto|fragole|conan|dio-ride/i.test(u);
  });

  const promos = [];
  await mapConcurrent(urlsToFetch, 5, async (url) => {
    try {
      const html = await fetchText(url);
      const ndMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!ndMatch) return;
      const nd = JSON.parse(ndMatch[1]);
      const mainPl = nd.props?.pageProps?.layoutData?.sitecore?.route?.placeholders?.['jss-main'];
      const rawTexts = collectSitecoreTexts(mainPl);
      const cleanTexts = rawTexts
        .map((t) => decodeHtmlText(t))
        .filter((t) => t.length > 25 && !/newsletter|cookie|privacy/i.test(t));

      const fullText = cleanTexts.join(' ');
      if (!fullText) return;

      const slug = url.split('/').pop();
      const listedTitle = candidateUrls.get(url) || slug.replace(/-/g, ' ');

      // Special multi-event page: /notizie-concorsi/dune-parte-tre
      if (slug === 'dune-parte-tre') {
        if (/Montesilvano/i.test(fullText)) {
          const mTimes = fullText.match(/Montesilvano[^:]*:\s*Dune Parte Uno ore (\d{2}:\d{2})\s*Dune Parte Due ore (\d{2}:\d{2})\s*Anteprima Dune Parte Tre ore (\d{2}:\d{2})/i);
          promos.push({
            filmKey: 'dune parte tre',
            cinemaId: 'the-space',
            type: 'evento',
            badge: 'Maratona Dune (3 film)',
            validity: mTimes
              ? `Mar 15 Dic a Montesilvano: Parte 1 (${mTimes[1]}), Parte 2 (${mTimes[2]}), Anteprima Parte 3 (${mTimes[3]})`
              : 'Mar 15 Dic: intera trilogia di Dune sul grande schermo',
            dates: dateSet.has('2026-12-15') ? ['2026-12-15'] : [],
            description: 'Biglietto valido per tutti e tre i film della maratona (o anche solo per l’anteprima di Dune: Parte Tre).',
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
            description: 'Al termine di ogni spettacolo di Dune: Parte Due è incluso un contenuto inedito di Dune: Parte Tre.',
            url,
          });
        }
        return;
      }

      // Parse single-day gadget offer: "Acquista online per ... <weekday> <day> <month> ... e ricevi ..."
      const singleDayMatch = fullText.match(
        /Acquista online[^.]{0,90}?(?:lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica)\s+(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)[^.]*?e ricevi\s+([^.!]+)[.!]/i
      );

      if (singleDayMatch) {
        const targetISO = resolveItalianDayMonthToISO(singleDayMatch[1], singleDayMatch[2], todayISO);
        if (targetISO && targetISO < todayISO) {
          // Expired gadget promo (e.g. 29 luglio, 19 novembre, 3 dicembre, 10 dicembre)
          return;
        }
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
        return;
      }

      // Menu / ongoing bar promo ("Da lunedì 7 dicembre ... fino a esaurimento scorte")
      if (/^men[uù]/i.test(listedTitle) || slug.startsWith('menu-')) {
        const startMatch = fullText.match(/Da\s+(?:lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica)\s+(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)/i);
        const startISO = startMatch ? resolveItalianDayMonthToISO(startMatch[1], startMatch[2], todayISO) : null;
        // Skip very old menus (> 30 days ago)
        if (startISO && startISO < addDaysISO(todayISO, -30)) return;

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
    } catch {
      // ignore
    }
  });

  return promos;
}

async function scrapeTheSpaceMontesilvano(allowedDates) {
  console.log('Scraping The Space Cinema (Montesilvano)...');
  const todayISO = allowedDates[0];
  const dateSet = new Set(allowedDates);

  const authRes = await fetchWithRetry('https://www.thespacecinema.it/api/microservice/auth/token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Origin: 'https://www.thespacecinema.it',
      Referer: 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
    },
  });
  if (!authRes.ok) throw new Error(`The Space auth failed: HTTP ${authRes.status}`);

  const setCookies = authRes.headers.getSetCookie ? authRes.headers.getSetCookie() : [];
  const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
  if (!cookieHeader) throw new Error('The Space auth did not return session cookies');

  const [filmsRes, newsPromos] = await Promise.all([
    fetchWithRetry('https://www.thespacecinema.it/api/microservice/showings/cinemas/1026/films', {
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        Referer: 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
      },
    }),
    fetchTheSpacePromos(todayISO, dateSet),
  ]);

  if (!filmsRes.ok) throw new Error(`The Space films failed: HTTP ${filmsRes.status}`);
  const filmsJson = await filmsRes.json();

  const results = [];
  for (const f of filmsJson.result || []) {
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
        const lang = attrs.find((a) => a.attributeType === 'Language')?.name || '';
        const specials = attrs
          .filter((a) => a.attributeType === 'Session_Special' && a.name)
          .map((a) => a.name.trim());

        const tags = [];
        if (/lingua originale/i.test(lang)) tags.push('V.O.');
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
          bookingUrl: s.bookingUrl ? `https://www.thespacecinema.it${s.bookingUrl}` : f.filmUrl,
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
        url: f.filmUrl || 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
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
        url: f.filmUrl || 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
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
        url: f.filmUrl,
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
        url: f.filmUrl,
      });
    }

    // Match scraped /notizie-concorsi promos strictly by full normalized title (or non-sequel prefix)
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

    results.push({
      cinemaId: 'the-space',
      rawTitle: f.filmTitle,
      poster: f.posterImageSrc || '',
      url: f.filmUrl || 'https://www.thespacecinema.it/cinema/montesilvano/al-cinema',
      durationMinutes: f.runningTime && !f.isDurationUnknown ? Number(f.runningTime) : null,
      genres: (f.genres || []).map(capitalizeGenre).filter(Boolean),
      synopsis: (f.synopsisShort || '').replace(/\s+/g, ' ').trim().slice(0, 360),
      events,
      showtimesByDate,
    });
  }

  return results;
}

// ============================================================================
// MERGE & DEDUPLICATE
// ============================================================================

function findMatchingFilm(mergedList, rawTitle) {
  const fullKey = normalizeTitleKey(rawTitle);
  const tokenKey = normalizeTokenKey(rawTitle);
  const { main: mainKey, sub: subKey } = splitMainAndSubtitle(rawTitle);

  for (const film of mergedList) {
    if (film._keys.has(fullKey)) return film;
  }

  if (tokenKey.length >= 8) {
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

function mergeCinemaData(cinemaEntries, allowedDates) {
  const merged = [];

  for (const item of cinemaEntries) {
    const fullKey = normalizeTitleKey(item.rawTitle);
    const tokenKey = normalizeTokenKey(item.rawTitle);
    const { main: mainKey } = splitMainAndSubtitle(item.rawTitle);
    const displayTitle = cleanDisplayTitle(item.rawTitle);

    let film = findMatchingFilm(merged, item.rawTitle);
    if (!film) {
      film = {
        id: slugifyId(displayTitle || fullKey),
        title: displayTitle,
        poster: item.poster || '',
        durationMinutes: item.durationMinutes || null,
        genres: [...item.genres],
        synopsis: item.synopsis || '',
        isEvent: false,
        events: [],
        showtimesByDate: {},
        _keys: new Set([fullKey]),
        _tokenKeys: new Set(tokenKey ? [tokenKey] : []),
        _mainKeys: new Set(mainKey ? [mainKey] : []),
      };
      merged.push(film);
    } else {
      film._keys.add(fullKey);
      if (tokenKey) film._tokenKeys.add(tokenKey);
      if (mainKey) film._mainKeys.add(mainKey);
      if (
        displayTitle.length > 0 &&
        film.title === film.title.toUpperCase() &&
        displayTitle !== displayTitle.toUpperCase()
      ) {
        film.title = displayTitle;
      }
      if (!film.poster && item.poster) film.poster = item.poster;
      if (!film.durationMinutes && item.durationMinutes) film.durationMinutes = item.durationMinutes;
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
        if (!list.some((x) => x.time === st.time && x.format === st.format)) {
          list.push(st);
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

async function main() {
  const todayISO = getRomeTodayISO();
  const allowedDates = Array.from({ length: DAYS_WINDOW }, (_, i) => addDaysISO(todayISO, i));

  const [arcaRes, uciRes, tsRes] = await Promise.allSettled([
    scrapeMultiplexArca(allowedDates),
    scrapeUciMegalo(allowedDates),
    scrapeTheSpaceMontesilvano(allowedDates),
  ]);

  const allEntries = [];
  const counts = {};

  for (const [name, res] of [
    ['arca', arcaRes],
    ['uci-megalo', uciRes],
    ['the-space', tsRes],
  ]) {
    if (res.status === 'fulfilled') {
      counts[name] = res.value.length;
      allEntries.push(...res.value);
    } else {
      counts[name] = 0;
      console.error(`ERROR scraping ${name}:`, res.reason);
    }
  }

  const films = mergeCinemaData(allEntries, allowedDates);

  if (films.length === 0) {
    console.error('ERRORE: Nessun film estratto da nessun cinema. Salvataggio annullato.');
    process.exit(1);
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

  const outPath = path.resolve(process.cwd(), 'public', 'programmazione.json');
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(output, null, 2), 'utf8');

  const eventsCount = films.filter((f) => f.isEvent).length;
  console.log('\n--- SCRAPING COMPLETATO ---');
  console.log('Film estratti per cinema:', counts);
  console.log(`Film unificati totali: ${films.length} (di cui ${eventsCount} con eventi/promo)`);
  console.log(`Giorni coperti (${activeDates.length}): ${activeDates.map((d) => `${d.label} (${d.date})`).join(', ')}`);
  console.log(`Salvato in: ${outPath}`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
