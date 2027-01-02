export const CINEMA_STYLES = {
  'uci-megalo': {
    id: 'uci-megalo',
    shortLabel: 'UCI Megalò',
    cityLabel: 'Chieti',
    colorName: 'Blu',
    dotClass: 'bg-blue-400',
    textClass: 'text-blue-300',
    badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
    filterActiveClass:
      'bg-blue-500/20 text-blue-200 border-blue-400 shadow-[0_0_16px_-4px_rgba(59,130,246,0.55)]',
    rowBorderClass: 'border-l-blue-500',
    rowBgClass: 'bg-blue-500/[0.05]',
    timeBtnClass:
      'bg-blue-500/12 hover:bg-blue-500/25 active:bg-blue-500/30 text-blue-100 border-blue-500/35',
  },
  'the-space': {
    id: 'the-space',
    shortLabel: 'The Space',
    cityLabel: 'Montesilvano',
    colorName: 'Arancione',
    dotClass: 'bg-orange-400',
    textClass: 'text-orange-300',
    badgeClass: 'bg-orange-500/15 text-orange-200 border-orange-500/40',
    filterActiveClass:
      'bg-orange-500/20 text-orange-100 border-orange-400 shadow-[0_0_16px_-4px_rgba(249,115,22,0.55)]',
    rowBorderClass: 'border-l-orange-500',
    rowBgClass: 'bg-orange-500/[0.05]',
    timeBtnClass:
      'bg-orange-500/12 hover:bg-orange-500/25 active:bg-orange-500/30 text-orange-100 border-orange-500/35',
  },
  arca: {
    id: 'arca',
    shortLabel: 'Arca',
    cityLabel: 'Spoltore',
    colorName: 'Giallo',
    dotClass: 'bg-yellow-400',
    textClass: 'text-yellow-300',
    badgeClass: 'bg-yellow-400/15 text-yellow-200 border-yellow-400/40',
    filterActiveClass:
      'bg-yellow-400/20 text-yellow-100 border-yellow-400 shadow-[0_0_16px_-4px_rgba(250,204,21,0.5)]',
    rowBorderClass: 'border-l-yellow-400',
    rowBgClass: 'bg-yellow-400/[0.05]',
    timeBtnClass:
      'bg-yellow-400/12 hover:bg-yellow-400/25 active:bg-yellow-400/30 text-yellow-100 border-yellow-400/35',
  },
  'movieplex-aquila': {
    id: 'movieplex-aquila',
    shortLabel: 'Movieplex',
    cityLabel: "L'Aquila",
    colorName: 'Rosso',
    dotClass: 'bg-red-400',
    textClass: 'text-red-300',
    badgeClass: 'bg-red-500/15 text-red-200 border-red-500/40',
    filterActiveClass:
      'bg-red-500/20 text-red-100 border-red-400 shadow-[0_0_16px_-4px_rgba(239,68,68,0.55)]',
    rowBorderClass: 'border-l-red-500',
    rowBgClass: 'bg-red-500/[0.05]',
    timeBtnClass:
      'bg-red-500/12 hover:bg-red-500/25 active:bg-red-500/30 text-red-100 border-red-500/35',
  },
};

export const ZONES = [
  {
    id: 'costa',
    label: 'PE / CH',
    cinemaIds: ['arca', 'uci-megalo', 'the-space'],
  },
  {
    id: 'aquila',
    label: "L'Aquila",
    cinemaIds: ['movieplex-aquila'],
  },
  {
    id: 'all',
    label: 'Tutti',
    cinemaIds: null,
  },
];

export function getCinemaStyle(cinemaId) {
  return (
    CINEMA_STYLES[cinemaId] || {
      id: cinemaId,
      shortLabel: cinemaId,
      cityLabel: '',
      dotClass: 'bg-slate-400',
      textClass: 'text-slate-300',
      badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
      filterActiveClass: 'bg-slate-700 text-white border-slate-400',
      rowBorderClass: 'border-l-slate-500',
      rowBgClass: 'bg-slate-800/30',
      timeBtnClass: 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700',
    }
  );
}
