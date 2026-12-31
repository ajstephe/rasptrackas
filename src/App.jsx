import { isSetUp } from './components/SetupCard.jsx';
import { deductionsFor } from './lib/deductions.js';
import AnnualStatement from './components/AnnualStatement.jsx';
import { themeInSeason, SEASONAL_THEMES, SEASON_META, seasonUntil, seasonKey, rememberPreSeasonTheme, preSeasonTheme, seasonNoticeSeen, markSeasonNoticeSeen } from './seasonal.js';
import { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback, lazy, Suspense } from "react";
import { createPortal, flushSync } from "react-dom";
// @supabase/supabase-js is dynamically imported inside App() itself (see
// hasSupabaseConfig / the supabase state below) rather than statically here.
// Sign-in is mandatory in this build (no local-only bypass — see the
// comment on the auth-session effect), so this doesn't save anyone from
// ever loading it; what it does buy is a separate chunk the browser can
// fetch in parallel with, rather than bundled into, the main chunk every
// visitor's JS engine has to parse and evaluate before first paint.

import {
  CURRENT_FY_YEAR, PAY_PERIODS, FY_START, FY_END, getFYStartYearFor, generateFYPeriods,
  isWithinCloudRetention,
  daysInclusive,
  getUKTaxYearStart, localDateStr,
} from './lib/payPeriods.js';
import {
  PA_RATES, RATE_TIER_LABEL, RATE_TIER_MULT, getRates,
} from './lib/payRates.js';
import {
  payeTaxBreakdown, taperExtra,
} from './lib/tax.js';
import { fmt, fmtHrs, fmtGBP, fmtD, fmtRelTime, payLabel } from './lib/format.js';
import { submitWindow, shortDay, longDay } from './lib/deadline.js';
import {
  calcAutoOTHours, syncShiftTimesIntoForm,
} from './lib/shiftTimes.js';
import { KEYS, dualWrite, dualRead } from './lib/storage.js';
import { TabErrorBoundary } from './ErrorBoundary.jsx';
import { layoutFor, screenSize } from './lib/layout.js';
import { clockOffsetFrom, settingsUnsynced, mergeRemoteRows, dropUnheldSynced, hasNoPendingLocalEdit, computeRowPushDiff, chainSequential, remoteSettingsChanged, newestTheme, mergeSettings3, isStaleSettingsUpdate, applyRemoteDelta, findRemovedIds, findMissingIds, needsIdList, pullSince, advanceCursor, needsFullPull, pushModeFor, wipeAction, trackPending } from './lib/sync.js';
import { genRecordId } from './lib/ids.js';
import { migrateSettings, migrateEntries, cleanToilTaken, parseBackupFile } from './lib/migrations.js';
import { countSelectedClaims } from './lib/carms.js';
import { stashPendingConsent, takePendingConsent } from './lib/legal.js';
import {
  calcEntry as calcEntryPure,
  crossPeriodInfo as crossPeriodInfoPure,
  isOtSubmitted, isPaSubmitted, effectiveOtDate, effectivePaDate, paPayDate, paWindowFor,
} from './lib/calc.js';
import { buildPayYear, runPayYear, entryNet as entryNetPure, partNets, claimedParts, payDateOf } from './lib/payroll.js';
import { p45ForTaxYear } from './lib/forceMove.js';
import { Ico, ClockCashIcon, FireExitIcon } from './components/Icons.jsx';
import { PrivacyNotice } from './components/PrivacyNotice.jsx';
import { ToastStack } from './components/ToastStack.jsx';
import { SegSlider } from './components/SegSlider.jsx';
import { Tooltip } from './components/Tooltip.jsx';
import { useEscapeToClose } from './lib/useEscapeToClose.js';
import { useBackButtonCloses } from './lib/useBackButtonCloses.js';
import { useMountTransition, useLastTruthy } from './lib/useMountTransition.js';
import { useFocusTrap } from './lib/useFocusTrap.js';
import { haptic } from './lib/haptics.js';
import { springValue } from './lib/spring.js';
import { normaliseRecoveryWord, recoveryWordCandidates } from './lib/recoveryWord.js';
import { toilBatchesFor, expiredToilPayEntries } from './lib/toilExpiry.js';
// ── tabs are code-split, not bundled up front ───────────────────────────────
// Only one of these six is ever on screen at a time (via `tab` state below),
// so there's no reason all six ship in the initial JS payload — each becomes
// its own chunk. Left as plain lazy() below, a tab's chunk would only ever
// fetch the first time that tab is opened, flashing the Suspense spinner
// mid-session; the idle-time prefetch further down fetches them all
// shortly after load instead, so by the time anyone actually taps a nav
// icon the chunk is already cached and the switch is instant.
const loadTabToil = () => import('./components/TabToil.jsx');
const loadTabCarms = () => import('./components/TabCarms.jsx');
const loadTabDashboard = () => import('./components/TabDashboard.jsx');
const loadTabLogOvertime = () => import('./components/TabLogOvertime.jsx');
const loadTabSummary = () => import('./components/TabSummary.jsx');
const loadTabSettings = () => import('./components/TabSettings.jsx');
const TabToil = lazy(() => loadTabToil().then(m => ({ default: m.TabToil })));
const TabCarms = lazy(() => loadTabCarms().then(m => ({ default: m.TabCarms })));
const TabDashboard = lazy(() => loadTabDashboard().then(m => ({ default: m.TabDashboard })));
const TabLogOvertime = lazy(() => loadTabLogOvertime().then(m => ({ default: m.TabLogOvertime })));
const TabSummary = lazy(() => loadTabSummary().then(m => ({ default: m.TabSummary })));
const TabSettings = lazy(() => loadTabSettings().then(m => ({ default: m.TabSettings })));

// ── warm every tab chunk in the background ──────────────────────────────────
// The split above keeps first load small (only the tab you land on ships),
// but it means the FIRST visit to each of the other five tabs, every
// session, has to round-trip the network before it can render — that's the
// Suspense spinner flashing on every new tab you try. Once the app has had a
// moment to breathe, quietly fetch the rest so they're already sitting in
// the browser's cache by the time anyone taps a nav icon; nothing here
// blocks first paint or competes with it. requestIdleCallback isn't in
// Safari (so not on iOS, where this app mostly lives as a PWA) — the
// setTimeout fallback just waits a beat instead.
const idle = typeof window!=='undefined' && window.requestIdleCallback
  ? window.requestIdleCallback
  : (cb) => setTimeout(cb, 300);
idle(() => {
  loadTabDashboard(); loadTabLogOvertime(); loadTabSummary();
  loadTabCarms(); loadTabToil(); loadTabSettings();
});

// ─── ledger redesign tokens ────────────────────────────────────────────────
// The "one statement, not six boxes" visual direction: a single brass accent
// standing in for what used to be blue/purple/amber used purely for
// wayfinding (nav highlights, rate-tier selectors, hero underlines), and a
// tabular monospace face for every money/hours figure so columns of numbers
// actually line up like a real payslip. True semantic colour (green =
// settled, red = overdrawn/danger) is untouched — this only replaces
// decoration, never state. Kept as plain constants (not swapped into every
// existing blue literal app-wide) so this stays a scoped, reversible pass —
// see the ledger-redesign branch notes for what's in vs. out of scope.
// Figures font, set per theme in index.html (--num-font): IBM Plex Sans in
// Light, Dark and System; the other themes set their own.
const MONO  = 'var(--num-font)';
// Printed documents (payslip preview, archived year in print mode) never take
// the theme's fonts: the themes restyle anything set in var(--num-font), and
// pixel or display faces are hard to read on paper. Literal stacks here.
const PRINT_BODY = "'Inter',system-ui,-apple-system,'Segoe UI',Arial,sans-serif";
const PRINT_NUM  = "'Inter',system-ui,-apple-system,'Segoe UI',Arial,sans-serif";
// One accent + desktop-sidebar palette per Appearance option beyond the
// default light/dark pair — Corporate and Professional Light are
// fixed looks (see the :not([data-theme=...]) guards in index.html), each
// swapping the brass wayfinding colour for its own and, where the sidebar
// needs to diverge from its usual dark-navy vibrancy (Corporate's is plain
// black with white highlights, Professional's drops the glow entirely),
// carrying its own sidebar
// text/pill/button colours too. 'classic' covers system/light/dark, which
// all share today's brass-on-navy sidebar unchanged.

const SB_THEMES = [['system','Auto',['#f1f5f9','#16314f']],['light','Light',['#f1f5f9','#b8823f']],['dark','Dark',['#16314f','#b8823f']],['heritage','Astin Marton',['#00352f','#cedc00']],['barista','Barista',['#f2f0eb','#00704a']],['festive','Festive',['#0e2419','#c8102e']],['flagship','FlagCarrier',['#0a2356','#ef4a52']],['muji','Goji',['#4a3f35','#f1c9a5']],['arcade','Insert Coin',['#07060f','#ff2e88']],['claret','Irons',['#7a263a','#1bb1e7']],['corporate','JLewis',['#141414','#ffffff']],['lucha','Lucha Libre',['#f2e4c4','#c8102e']],['luftplane','Luftplane',['#05164d','#ffad00']],['miamidays','Miami Days',['#bdeefa','#ff4fa3']],['miami','Miami Nights',['#3a1660','#ff6ec7']],['midnight','Midnight',['#05080f','#22d3ee']],['tube','Mind the Gap',['#0019A8','#DC241F']],['energy','Monzter',['#000000','#8cf01e']],['desktop90s','90s Desktop',['#008080','#c0c0c0']],['professional','Pro',['#111827','#2dd4bf']]];
function SbSwatch({c,size=14,ring}) { return <span style={{width:size,height:size,borderRadius:'50%',flexShrink:0,background:`linear-gradient(135deg, ${c[0]} 50%, ${c[1]} 50%)`,boxShadow:ring?`0 0 0 2px ${ring}`:'0 0 0 1px rgba(255,255,255,0.25)'}}/>; }
function SidebarThemes({ themeMode, setTheme, THEME }) {
  // Computer-only theme picker, pinned to the bottom of the sidebar: one
  // button showing the current theme, which opens the full list above it.
  // Closes on a pick, Escape or a click anywhere else.
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  const btnRef = useRef(null);
  const panelRef = useRef(null);
  // The list opens as a two-column panel beside the sidebar, anchored to the
  // button's bottom edge: one tall column above the button ran off the top
  // of the screen once there were more than a dozen themes.
  const [pos, setPos] = useState(null);
  const place = () => { const r = btnRef.current?.getBoundingClientRect(); if (!r) return; const sb = btnRef.current.closest('.app-sidebar')?.getBoundingClientRect(); setPos({ left: (sb ? sb.right : r.right) + 12, bottom: Math.max(12, window.innerHeight - r.bottom) }); };
  useEffect(() => { if (!open) return; place(); window.addEventListener('resize', place); return () => window.removeEventListener('resize', place); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const onDown = e => { if (boxRef.current?.contains(e.target) || panelRef.current?.contains(e.target)) return; setOpen(false); };
    const onKey = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const cur = SB_THEMES.find(t=>t[0]===themeMode) || SB_THEMES[0];
  const sbThemes = SB_THEMES.filter(t=>themeInSeason(t[0]));
  // Seasonal themes get their own "Special" section above the everyday ones.
  const sbSpecial = sbThemes.filter(t=>SEASONAL_THEMES[t[0]]);
  const sbEveryday = sbThemes.filter(t=>!SEASONAL_THEMES[t[0]]);
  const sbHead = txt => <div role="presentation" style={{fontSize:'10px',fontWeight:900,letterSpacing:'0.08em',textTransform:'uppercase',color:'var(--quiet)',padding:'6px 9px 4px'}}>{txt}</div>;
  return (
    <div ref={boxRef} className="sidebar-theme-box" style={{marginTop:'auto',position:'relative',paddingTop:'12px'}}>
      {/* Rendered into <body>: inside the sidebar (fixed, overflow hidden) Safari
          clipped the panel away entirely, so it opened invisibly. */}
      {open&&pos&&createPortal(<div ref={panelRef} role="listbox" aria-label="Theme" style={{fontFamily:'var(--app-font)',color:'var(--ink)',position:'fixed',left:`${pos.left}px`,bottom:`${pos.bottom}px`,width:'400px',maxWidth:`calc(100vw - ${pos.left + 12}px)`,maxHeight:'calc(100vh - 24px)',overflowY:'auto',boxSizing:'border-box',background:'var(--surface)',border:'1px solid var(--border-2)',borderRadius:'13px',boxShadow:'0 12px 32px rgba(0,0,0,0.28)',padding:'8px',zIndex:50}}>
        {sbSpecial.length>0&&sbHead('Everyday')}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gridAutoFlow:'column',gridTemplateRows:`repeat(${Math.ceil(sbEveryday.length/2)}, auto)`,gap:'2px 6px'}}>
        {sbEveryday.map(([v,lbl,c])=>{ const on=themeMode===v; return (
          <button key={v} role="option" aria-selected={on} onClick={()=>{ setTheme(v); setOpen(false); }} className="tap-row" style={{display:'flex',alignItems:'center',gap:'9px',padding:'7px 9px',borderRadius:'8px',border:'none',cursor:'pointer',fontFamily:'inherit',fontSize:'12.5px',fontWeight:on?900:700,textAlign:'left',background:on?'var(--tint-brass)':'transparent',color:'var(--ink)'}}>
            <SbSwatch c={c} size={14}/>{lbl}{on&&<span style={{marginLeft:'auto',display:'flex'}}><Ico n="check" s={12} c="var(--ink)" w={3}/></span>}
          </button>); })}
        </div>
        {sbSpecial.length>0&&<>
          <div style={{height:'1px',background:'var(--border-2)',margin:'8px 2px 2px'}}/>
          {sbHead('Special')}
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'2px 6px'}}>
          {sbSpecial.map(([v,lbl,c])=>{ const on=themeMode===v, m=SEASON_META[v]||{}; return (
            <button key={v} role="option" aria-selected={on} title={`${m.occasion?m.occasion+' theme, ':''}${seasonUntil(v)}`} onClick={()=>{ setTheme(v); setOpen(false); }} className="tap-row" style={{display:'flex',alignItems:'center',gap:'9px',padding:'7px 9px',borderRadius:'8px',border:'none',cursor:'pointer',fontFamily:'inherit',fontSize:'12.5px',fontWeight:on?900:700,textAlign:'left',background:on?'var(--tint-brass)':'transparent',color:'var(--ink)',minWidth:0}}>
              <SbSwatch c={c} size={14}/><span style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{lbl}</span>
              <span style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:'5px',flexShrink:0}}>
                <span style={{fontSize:'10.5px',fontWeight:700,color:'var(--quiet)'}}>{seasonUntil(v).replace(/^until/,'to')}</span>
                {on&&<Ico n="check" s={12} c="var(--ink)" w={3}/>}
              </span>
            </button>); })}
          </div>
        </>}
      </div>, document.body)}
      <button ref={btnRef} onClick={()=>setOpen(o=>!o)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Theme: ${cur[1]}`} style={{width:'100%',minHeight:'50px',boxSizing:'border-box',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:'2px',padding:'9px 11px',borderRadius:'10px',border:`1px solid ${THEME.sidebarBtnBorder}`,background:THEME.sidebarBtnBg,cursor:'pointer',fontFamily:'inherit',fontSize:'12.5px',fontWeight:800,color:THEME.brassLight}}>
        <span style={{display:'flex',alignItems:'center',gap:'7px'}}><SbSwatch c={cur[2]} size={14}/> Theme</span>
        <span style={{fontSize:'10px',fontWeight:600,color:THEME.sidebarBtnSubtext}}>{cur[1]}</span>
      </button>
    </div>);
}

const THEME_PALETTES = {
  classic: {
    brass:'#b8823f', brassLight:'#e3bd85', pillShadow:'rgba(184,130,63,0.35)',
    sidebarText:'#93c5fd', sidebarTextActive:'#fff', sidebarDivider:'rgba(255,255,255,0.1)',
    sidebarGlow:'rgba(184,130,63,0.5)', sidebarPill:'rgba(184,130,63,0.18)',
    sidebarBtnBg:'rgba(184,130,63,0.16)', sidebarBtnBorder:'rgba(184,130,63,0.4)', sidebarBtnSubtext:'rgba(227,189,133,0.65)',
  },
  corporate: {
    brass:'#141414', brassLight:'#ffffff', navActiveIcon:'#ffffff', pillShadow:'rgba(20,20,20,0.25)',
    sidebarText:'#b5b3ae', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(255,255,255,0.12)',
    sidebarGlow:null, sidebarPill:'rgba(255,255,255,0.12)',
    sidebarBtnBg:'rgba(255,255,255,0.08)', sidebarBtnBorder:'rgba(255,255,255,0.3)', sidebarBtnSubtext:'rgba(255,255,255,0.6)',
  },

  professional: {
    brass:'#0f766e', brassLight:'#2dd4bf', pillShadow:'rgba(15,118,110,0.35)',
    sidebarText:'#94a3b8', sidebarTextActive:'#f8fafc', sidebarDivider:'rgba(255,255,255,0.08)',
    sidebarGlow:null, sidebarPill:'rgba(15,118,110,0.28)',
    sidebarBtnBg:'rgba(45,212,191,0.12)', sidebarBtnBorder:'rgba(45,212,191,0.35)', sidebarBtnSubtext:'rgba(45,212,191,0.6)',
  },
  midnight: {
    brass:'#0891b2', brassLight:'#67e8f9', pillShadow:'rgba(8,145,178,0.4)',
    sidebarText:'#5c7699', sidebarTextActive:'#e7ecf5', sidebarDivider:'rgba(255,255,255,0.08)',
    sidebarGlow:'rgba(34,211,238,0.16)', sidebarPill:'rgba(34,211,238,0.16)',
    sidebarBtnBg:'rgba(34,211,238,0.12)', sidebarBtnBorder:'rgba(34,211,238,0.32)', sidebarBtnSubtext:'rgba(103,232,249,0.6)',
  },
  // navActiveIcon (optional, falls back to brassLight) lets red mark only
  // the current tab — brassLight also colours Sync/Sign Out, where red
  // would read as an error.
  flagship: {
    brass:'#2b64c2', brassLight:'#8fb4f0', navActiveIcon:'#ef4a52', pillShadow:'rgba(43,100,194,0.35)',
    sidebarText:'#9fb3d6', sidebarTextActive:'#fff', sidebarDivider:'rgba(255,255,255,0.1)',
    sidebarGlow:'rgba(43,100,194,0.45)', sidebarPill:'rgba(43,100,194,0.38)',
    sidebarBtnBg:'rgba(143,180,240,0.12)', sidebarBtnBorder:'rgba(143,180,240,0.35)', sidebarBtnSubtext:'rgba(143,180,240,0.65)',
  },
  heritage: {
    brass:'#00665e', brassLight:'#cedc00', navActiveIcon:'#cedc00', pillShadow:'rgba(0,102,94,0.35)',
    sidebarText:'#9fc2ba', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(255,255,255,0.1)',
    sidebarGlow:'rgba(206,220,0,0.35)', sidebarPill:'rgba(206,220,0,0.16)',
    sidebarBtnBg:'rgba(206,220,0,0.12)', sidebarBtnBorder:'rgba(206,220,0,0.4)', sidebarBtnSubtext:'rgba(206,220,0,0.7)',
  },

  energy: {
    brass:'#0a0a0a', brassLight:'#8cf01e', navActiveIcon:'#8cf01e', pillShadow:'rgba(10,10,10,0.3)',
    sidebarText:'#a3a8a0', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(255,255,255,0.1)',
    sidebarGlow:'rgba(140,240,30,0.55)', sidebarPill:'rgba(140,240,30,0.14)',
    sidebarBtnBg:'rgba(140,240,30,0.1)', sidebarBtnBorder:'rgba(140,240,30,0.45)', sidebarBtnSubtext:'rgba(140,240,30,0.75)',
  },
  muji: {
    brass:'#7f0019', brassLight:'#f1c9a5', navActiveIcon:'#f1c9a5', pillShadow:'rgba(74,63,53,0.3)',
    sidebarText:'#c9bba8', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(255,255,255,0.12)',
    sidebarGlow:null, sidebarPill:'rgba(255,255,255,0.12)',
    sidebarBtnBg:'rgba(255,255,255,0.08)', sidebarBtnBorder:'rgba(255,255,255,0.3)', sidebarBtnSubtext:'rgba(255,255,255,0.65)',
  },
  miami: {
    brass:'#ff6ec7', brassLight:'#5ce1e6', navActiveIcon:'#5ce1e6', pillShadow:'rgba(255,110,199,0.45)',
    sidebarText:'#cbbbe8', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(92,225,230,0.25)',
    sidebarGlow:'rgba(255,110,199,0.5)', sidebarPill:'rgba(255,110,199,0.22)',
    sidebarBtnBg:'rgba(92,225,230,0.1)', sidebarBtnBorder:'rgba(92,225,230,0.45)', sidebarBtnSubtext:'rgba(92,225,230,0.8)',
  },
  miamidays: {
    brass:'#ff4fa3', brassLight:'#0e9aa7', navActiveIcon:'#ff4fa3', pillShadow:'rgba(255,79,163,0.35)',
    sidebarText:'#3d6a75', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(14,143,155,0.2)',
    sidebarGlow:null, sidebarPill:'#ff4fa3',
    sidebarBtnBg:'rgba(14,143,155,0.08)', sidebarBtnBorder:'rgba(14,143,155,0.4)', sidebarBtnSubtext:'#0a6e78',
  },
  claret: {
    brass:'#7a263a', brassLight:'#1bb1e7', navActiveIcon:'#7a263a', pillShadow:'rgba(122,38,58,0.35)',
    sidebarText:'#f0d9df', sidebarTextActive:'#5a1a2a', sidebarDivider:'rgba(255,255,255,0.18)',
    sidebarGlow:null, sidebarPill:'#9fdcf6',
    sidebarBtnBg:'rgba(255,255,255,0.08)', sidebarBtnBorder:'rgba(159,220,246,0.55)', sidebarBtnSubtext:'#9fdcf6',
  },
  barista: {
    brass:'#00704a', brassLight:'#c8a97e', navActiveIcon:'#00704a', pillShadow:'rgba(0,112,74,0.3)',
    sidebarText:'#d4e9e2', sidebarTextActive:'#1e3932', sidebarDivider:'rgba(255,255,255,0.15)',
    sidebarGlow:null, sidebarPill:'#d4e9e2',
    sidebarBtnBg:'rgba(255,255,255,0.07)', sidebarBtnBorder:'rgba(200,169,126,0.6)', sidebarBtnSubtext:'#c8a97e',
  },
  festive: {
    brass:'#c8102e', brassLight:'#e8b64c', navActiveIcon:'#e8b64c', pillShadow:'rgba(200,16,46,0.4)',
    sidebarText:'#cfd9cf', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(232,182,76,0.25)',
    sidebarGlow:null, sidebarPill:'rgba(200,16,46,0.85)',
    sidebarBtnBg:'rgba(232,182,76,0.08)', sidebarBtnBorder:'rgba(232,182,76,0.45)', sidebarBtnSubtext:'#e8b64c',
  },
  // Windows 95: a grey Start-menu sidebar, items highlighted navy.
  desktop90s: {
    brass:'#000080', brassLight:'#000080', navActiveIcon:'#ffffff', pillShadow:'none',
    sidebarText:'#000000', sidebarTextActive:'#ffffff', sidebarDivider:'#808080',
    sidebarGlow:null, sidebarPill:'#000080',
    sidebarBtnBg:'#c0c0c0', sidebarBtnBorder:'#808080', sidebarBtnSubtext:'#404040',
  },
  arcade: {
    brass:'#ff2e88', brassLight:'#ffe600', navActiveIcon:'#ffe600', pillShadow:'rgba(255,46,136,0.45)',
    sidebarText:'#b9b2e6', sidebarTextActive:'#ffe600', sidebarDivider:'rgba(0,240,255,0.25)',
    sidebarGlow:'rgba(255,46,136,0.5)', sidebarPill:'rgba(255,46,136,0.2)',
    sidebarBtnBg:'rgba(0,240,255,0.08)', sidebarBtnBorder:'rgba(0,240,255,0.5)', sidebarBtnSubtext:'rgba(255,230,0,0.85)',
  },
  // Lucha Libre: a printed poster, chilli red and marigold on black.
  lucha: {
    brass:'#c8102e', brassLight:'#ffc93c', navActiveIcon:'#ffc93c', pillShadow:'rgba(200,16,46,0.35)',
    sidebarText:'#e9dcc0', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(255,201,60,0.25)',
    sidebarGlow:null, sidebarPill:'#c8102e',
    sidebarBtnBg:'rgba(255,201,60,0.08)', sidebarBtnBorder:'rgba(255,201,60,0.55)', sidebarBtnSubtext:'#ffc93c',
  },
  tube: {
    brass:'#DC241F', brassLight:'#FFD329', navActiveIcon:'#DC241F', pillShadow:'rgba(220,36,31,0.3)',
    sidebarText:'#c9d1ff', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(255,255,255,0.15)',
    sidebarGlow:null, sidebarPill:'rgba(255,255,255,0.1)',
    sidebarBtnBg:'rgba(255,255,255,0.08)', sidebarBtnBorder:'rgba(255,211,41,0.5)', sidebarBtnSubtext:'rgba(255,211,41,0.85)',
  },

  luftplane: {
    brass:'#05164d', brassLight:'#ffad00', navActiveIcon:'#ffad00', pillShadow:'rgba(5,22,77,0.3)',
    sidebarText:'#aab3d6', sidebarTextActive:'#ffffff', sidebarDivider:'rgba(255,255,255,0.12)',
    sidebarGlow:null, sidebarPill:'rgba(255,255,255,0.12)',
    sidebarBtnBg:'rgba(255,173,0,0.1)', sidebarBtnBorder:'rgba(255,173,0,0.45)', sidebarBtnSubtext:'rgba(255,173,0,0.75)',
  },
};
const THEME_IDS = ['system','light','dark','corporate','professional','midnight','flagship','heritage','energy','muji','luftplane','miami','miamidays','claret','barista','festive','desktop90s','tube','arcade','lucha'];
// Same check TabSummary's calendar swipe already makes before its own
// snap-back — used by the pull-to-refresh indicator's settle transition
// below for the same reason: the live drag tracks the finger regardless
// (direct manipulation, not a decorative animation), only the spring-back
// afterwards should respect it.
const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// Same "hide scrollbars on touch, keep them on desktop" call as the
// ::-webkit-scrollbar media query below — Firefox's equivalent
// (scrollbar-width) has to be set inline rather than in that same media
// query, since it lives on an inline style object (S.main) rather than a
// CSS class. Evaluated fresh each render, same as prefersReducedMotion —
// pointer capability doesn't change mid-session, so no listener needed.
const prefersCoarsePointer = () => typeof window !== 'undefined' && window.matchMedia && (window.matchMedia('(pointer:coarse)').matches || window.matchMedia('(hover:none)').matches);

// Shared by both the mobile bottom nav and the wide-screen sidebar — one
// list, so the two can never disagree about what the tabs are.
const NAV_TABS = [
  {id:'dashboard',n:'home', lbl:'Home'},
  {id:'add',      n:'plus', lbl:'Log Overtime'},
  {id:'months',   n:'cal',  lbl:'Summary'},
  {id:'carms',    n:'send',  lbl:'Awaits Submission', short:'Awaits'},
  {id:'graph',    n:'clock', lbl:'TOIL'},
  {id:'settings', n:'dots', lbl:'More'},
];

// ─── auth: supabase client ─────────────────────────────────────────────────────
// Sign in / sign up / sign out, or local-only mode. Once signed in, shifts,
// TOIL taken and settings are encrypted on the phone with the account's data
// key before they're synced; localStorage stays the working copy.
let supabaseUrl, supabaseAnonKey;
try {
  supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
} catch(_){}
// If the environment variables are missing or malformed, supabase stays null
// rather than throwing — the app falls back to local-only behaviour instead
// of a blank white screen. Every call site below checks for this.
// Config presence only (no import needed to know this) — decides whether
// App() should even bother dynamically importing the client below.
const hasSupabaseConfig = !!(supabaseUrl && supabaseAnonKey);

// ─── crypto: data key wrap/unwrap ──────────────────────────────────────────
// Every user's shift data is encrypted with a single random "data key" (DEK),
// generated once at sign-up. The DEK itself never leaves the device in the
// clear — it's wrapped (encrypted) by a key derived from the login password,
// AND separately wrapped again by a key derived from the recovery word.
// Either secret alone is enough to unwrap the same DEK; losing one doesn't
// affect the other. Supabase only ever stores the wrapped (still-encrypted)
// copies — it never sees the DEK, the password, or the recovery word.
// Verified independently (round-trip via both paths, wrong-secret rejection,
// uniqueness of salts/IVs) before being wired in here — see build notes.
const _enc = new TextEncoder();
const _dec = new TextDecoder();
const b64encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const b64decode = (str) => Uint8Array.from(atob(str), c => c.charCodeAt(0));

async function deriveKekFromSecret(secret, saltB64, iterations) {
  const salt = b64decode(saltB64);
  const keyMaterial = await crypto.subtle.importKey('raw', _enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    true,
    ['wrapKey', 'unwrapKey']
  );
}
const randomSaltB64 = () => b64encode(crypto.getRandomValues(new Uint8Array(16)));
const generateDataKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);

// Wraps dataKey under a secret (password or recovery word). Returns a single
// base64 blob (IV + wrapped key bytes, concatenated) plus the salt used —
// matches the schema's wrapped_dek / kek_salt columns exactly, no extra IV
// column needed.
async function wrapDataKey(dataKey, secret, iterations) {
  const salt = randomSaltB64();
  const kek = await deriveKekFromSecret(secret, salt, iterations);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrappedBytes = new Uint8Array(await crypto.subtle.wrapKey('raw', dataKey, kek, { name: 'AES-GCM', iv }));
  const combined = new Uint8Array(iv.length + wrappedBytes.length);
  combined.set(iv, 0);
  combined.set(wrappedBytes, iv.length);
  return { wrapped: b64encode(combined), salt };
}

async function unwrapDataKey(wrappedB64, saltB64, secret, iterations) {
  const kek = await deriveKekFromSecret(secret, saltB64, iterations);
  const combined = b64decode(wrappedB64);
  const iv = combined.slice(0, 12);
  const wrappedBytes = combined.slice(12);
  return crypto.subtle.unwrapKey(
    'raw', wrappedBytes, kek, { name: 'AES-GCM', iv },
    { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']
  );
}

// Encrypts/decrypts the actual row payloads (entries, toilTaken, settings)
// under the (already-unwrapped, in-memory) data key. Same IV-bundled blob
// pattern, matching the ciphertext text column.
async function encryptWithDataKey(dataKey, plainObj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintextBytes = _enc.encode(JSON.stringify(plainObj));
  const ctBytes = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dataKey, plaintextBytes));
  const combined = new Uint8Array(iv.length + ctBytes.length);
  combined.set(iv, 0);
  combined.set(ctBytes, iv.length);
  return b64encode(combined);
}

async function decryptWithDataKey(dataKey, blobB64) {
  const combined = b64decode(blobB64);
  const iv = combined.slice(0, 12);
  const ctBytes = combined.slice(12);
  const plaintextBytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, dataKey, ctBytes);
  return JSON.parse(_dec.decode(plaintextBytes));
}

// Recovery-word validation: 5+ characters, not on a short blocklist of
// obviously-guessable words. At this length the blocklist is doing most of
// the real work, not the length check — deliberate trade-off, not an
// oversight.
const RECOVERY_MIN_LENGTH = 5;
const RECOVERY_BLOCKLIST = ['password','overtime','shift','shift1','police','london','metro','12345','qwerty','letmein','admin','welcome','abcde','testy'];
const SUPPORT_EMAIL = 'ajstephe@me.com';
// Plain-English versions of the messages the sign-in service returns, so a
// colleague sees what to do rather than a raw server string.
// Where an email confirmation link lands. Read once at start-up, before the
// Supabase client reads (and clears) the link details from the address bar.
const CONFIRM_REDIRECT = typeof window!=='undefined' ? window.location.origin + '/?confirmed=1' : undefined;
const LANDING = (() => {
  try {
    const h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const q = new URLSearchParams(window.location.search);
    const linkError = h.get('error_code') || q.get('error_code') || h.get('error') || q.get('error');
    const confirmed = !linkError && (h.get('type')==='signup' || q.get('confirmed')==='1');
    if (linkError) window.history.replaceState(null, '', window.location.pathname);
    // Links from the email templates carry a one-time token_hash that's only
    // spent when the person taps the button on the landing card. Mail
    // scanners (Microsoft Safe Links and the like) open every link they see,
    // and used to spend the token before the person ever got there.
    const tokenType = q.get('type');
    const tokenHash = !linkError && ['email','signup','recovery'].includes(tokenType) ? q.get('token_hash') : null;
    return { confirmed, linkError, tokenHash, tokenType };
  } catch (_) { return { confirmed:false, linkError:null, tokenHash:null, tokenType:null }; }
})();

const friendlyAuthError = (err) => {
  const m = String((err && (err.message || err)) || '').toLowerCase();
  if (!m) return 'Something went wrong. Try again.';
  if (m.includes('failed to fetch') || m.includes('network') || m.includes('load failed') || m.includes('timeout')) return 'Couldn\u2019t reach the server. Check your signal and try again.';
  if (m.includes('invalid login credentials')) return 'That email and password don\u2019t match. Check them and try again.';
  if (m.includes('email not confirmed')) return 'Confirm your email first: open the link we sent you, then sign in. Not there? Check your junk folder for an email from OT Tracker.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'There\u2019s already an account with that email. Sign in instead.';
  // The email limit is project-wide and resets hourly, so "wait a minute"
  // just sends people round in circles hammering the button.
  if (err?.code === 'over_email_send_rate_limit' || m.includes('email rate limit')) return 'Lots of people are signing up right now and we can’t send any more emails for the moment. Try again in an hour.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Too many tries. Wait a minute, then try again.';
  if (m.includes('password should be') || m.includes('weak password')) return 'Choose a longer password: at least 8 characters.';
  if (m.includes('different from the old')) return 'Your new password must be different from your current one.';
  return 'Something went wrong. Try again.';
};
const PASSWORD_KDF_ITERATIONS = 210000; // used every sign-in, cost stays invisible
const RECOVERY_KDF_ITERATIONS = 600000; // used maybe once ever, so it can afford to be slower

// How long the Undo on a restored backup stays live; a sync runs once it closes.
const RESTORE_UNDO_MS = 12000;


// ─── auth screens ───────────────────────────────────────────────────────────
// Phase 1 scope: sign in, sign up, forgot-password request, and the
// local-only escape hatch. Recovery-secret setup and real cloud sync of
// entries/toilTaken/settings are phase 2, once the data-key wrap/unwrap
// functions exist — signing up here does not yet mean data is backed up.
// "4 minutes ago" that keeps counting on its own. It used to be a
// once-a-minute tick on the whole app, which redrew every screen just to
// move this one label along.
function RelTime({ ts }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick(t => t + 1), 60000); return () => clearInterval(id); }, []);
  return fmtRelTime(ts);
}

function AuthScreens({ supabase, addToast, toasts, dismissToast, setAuthFlowBusy, onUnlocked, startInPasswordRecovery, onRecoveryComplete, isWide }) {
  const [screen, setScreen]         = useState(startInPasswordRecovery ? 'set-new-password' : 'signin'); // 'signin' | 'signup' | 'forgot' | 'recovery-setup' | 'set-new-password' | 'recovery-unlock'
  const [email, setEmail]           = useState('');
  const [password, setPassword]     = useState('');
  const [password2, setPassword2]   = useState('');
  const [recoveryWord, setRecoveryWord] = useState('');
  const [busy, setBusy]             = useState(false);
  const [error, setError]           = useState('');
  const [forgotSent, setForgotSent] = useState(false);
  const [noRecoveryWarning, setNoRecoveryWarning] = useState(false);
  const [agreedToPrivacy, setAgreedToPrivacy] = useState(false);
  const [showPrivacyNotice, setShowPrivacyNotice] = useState(false);
  const [recoveryWord2, setRecoveryWord2] = useState('');
  const [wroteItDown, setWroteItDown] = useState(false);
  const [showRecovery, setShowRecovery] = useState(true);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [resent, setResent] = useState(false);
  // Arriving from the confirmation email: say so, and fill in the email address.
  const [landing, setLanding] = useState(
    LANDING.tokenHash ? (LANDING.tokenType==='recovery' ? 'reset-pending' : 'confirm-pending')
    : LANDING.confirmed ? 'confirmed' : LANDING.linkError ? 'link-error' : null);
  useEffect(() => {
    if (landing!=='confirmed' || !supabase) return;
    supabase.auth.getSession().then(({ data }) => { const em = data?.session?.user?.email; if (em) setEmail(e => e || em); }).catch(()=>{});
    if (window.location.search.includes('confirmed=1')) window.history.replaceState(null, '', window.location.pathname);
  }, [landing, supabase]);

  // Where they are in sign-up: create, confirm email, recovery word.
  const Steps = ({ at }) => (
    <div aria-label={`Step ${at} of 3`} style={{display:'flex',gap:'6px',margin:'-4px 0 20px'}}>
      {['Create account','Confirm email','Recovery word'].map((t,i)=>{ const n=i+1, done=n<at, cur=n===at;
        return <div key={t} style={{flex:1,minWidth:0}}>
          <div style={{height:'4px',borderRadius:'2px',background:done||cur?'var(--accent)':'var(--surface-2)',opacity:done?0.5:1,marginBottom:'6px'}}/>
          <div style={{fontSize:'10.5px',fontWeight:cur?900:700,color:cur?'var(--ink)':'var(--quiet)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{done?'\u2713 ':''}{t}</div>
        </div>; })}
    </div>);
  const AS = {
    // Dark blue page — deliberately different from the rest of the app's
    // light theme, matching the brand-moment treatment requested for this
    // screen specifically. #0f2744 matches the app's own theme-color, so
    // it's not a new colour being introduced, just used at page-scale here.
    page: {display:'flex',flexDirection:'column',minHeight:'100dvh',maxWidth:isWide?'none':'600px',margin:'0 auto',background:'var(--navy)',fontFamily:'var(--app-font)',color:'var(--ink)',boxSizing:'border-box',position:'relative',overflowY:'auto',overscrollBehavior:'contain'},
    cardWrap: {flex:1,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px',position:'relative',zIndex:1,minHeight:0},
    card: {width:'100%',maxWidth:isWide?'460px':'none',background:'var(--surface)',borderRadius:'18px',padding:isWide?'34px 30px 28px':'26px 22px 22px',boxShadow:'0 12px 34px rgba(0,0,0,0.28)',boxSizing:'border-box'},
    label:{display:'block',fontSize:'9px',color:'var(--muted)',margin:'0 0 6px',fontWeight:900,textTransform:'uppercase',letterSpacing:'1.5px'},
    input:{width:'100%',background:'var(--surface-2)',border:'none',padding:'12px 15px',borderRadius:'13px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',boxSizing:'border-box',color:'var(--ink)',marginBottom:'14px'},
    err:{fontSize:'12px',color:'var(--text-red-deep)',margin:'-10px 0 14px',fontWeight:700},
    btn:{width:'100%',padding:'13px 0',borderRadius:'13px',border:'none',fontFamily:'inherit',fontSize:'14px',fontWeight:800,cursor:'pointer',background:'var(--accent)',color:'#fff'},
    btnGhost:{width:'100%',padding:'12px 0',borderRadius:'13px',border:'1.5px solid var(--border)',fontFamily:'inherit',fontSize:'14px',fontWeight:800,cursor:'pointer',background:'var(--surface)',color:'var(--ink)',marginTop:'10px'},
    linkRow:{textAlign:'center',marginTop:'14px',fontSize:'13px',color:'var(--quiet)',fontWeight:700},
    link:{color:'var(--accent)',cursor:'pointer',background:'none',border:'none',padding:0,font:'inherit',fontWeight:800},
    note:{display:'flex',gap:'9px',background:'var(--tint-purple)',borderRadius:'13px',padding:'12px 13px',marginBottom:'16px',fontSize:'12.5px',lineHeight:1.5,color:'var(--tag-purple)',fontWeight:600},
    divider:{display:'flex',alignItems:'center',justifyContent:'center',gap:'10px',margin:'14px 0',fontSize:'11.5px',color:'var(--quiet)',fontWeight:700},
  };

  const validEmail = /\S+@\S+\.\S+/.test(email);

  const handleSignIn = async () => {
    setError('');
    if (!validEmail) { setError('Enter a valid email address'); return; }
    setBusy(true);
    let data, err;
    try { ({ data, error: err } = await supabase.auth.signInWithPassword({ email, password })); }
    catch (e) { err = e; }
    if (err) {
      setBusy(false); setError(friendlyAuthError(err));
      setNeedsConfirm(String(err.message||'').toLowerCase().includes('email not confirmed')); setResent(false);
      return;
    }
    setNeedsConfirm(false);
    // Covers an account that signed up but never finished recovery-secret
    // setup (e.g. email confirmation delayed the first real session).
    // A failed lookup (no signal, server blip) must never be read as "this
    // account has no key": that path creates a NEW key and would make every
    // shift already in the cloud unreadable. Only a clean "no row" answer
    // goes on to recovery-word setup.
    let keyRow, keyErr;
    try { ({ data: keyRow, error: keyErr } = await supabase.from('user_keys')
      .select('wrapped_dek, kek_salt, kek_iterations, wrapped_dek_recovery')
      .eq('user_id', data.user.id).maybeSingle()); }
    catch (e) { keyErr = e; }
    if (keyErr) {
      setBusy(false);
      try { await supabase.auth.signOut(); } catch(_) {}
      setError('Couldn\u2019t reach the server to unlock your data. Check your signal and try again.');
      return;
    }
    if (!keyRow) {
      setBusy(false);
      if (setAuthFlowBusy) setAuthFlowBusy(true);
      setScreen('recovery-setup');
      return;
    }
    try {
      const dek = await unwrapDataKey(keyRow.wrapped_dek, keyRow.kek_salt, password, keyRow.kek_iterations);
      setBusy(false);
      setPassword('');
      if (onUnlocked) onUnlocked(dek);
      if (onRecoveryComplete) onRecoveryComplete();
    } catch (e) {
      // Password accepted but the data key won't open with it. That happens
      // when a password reset was left before the recovery word step (a
      // reload, or the app closed). The recovery word still opens it, and
      // handleRecoveryUnlock then locks it under this password, so offer
      // that rather than leaving them stuck.
      setBusy(false);
      if (keyRow.wrapped_dek_recovery) { setRecoveryWord(''); setNoRecoveryWarning(false); setScreen('recovery-unlock'); return; }
      setError(`Signed in, but couldn\u2019t unlock your data. Please email ${SUPPORT_EMAIL} rather than trying again.`);
    }
  };

  const handleSignUp = async () => {
    setError('');
    if (!validEmail) { setError('Enter a valid email address'); return; }
    if (password.length < 8) { setError('Password must be at least 8 characters'); return; }
    if (password !== password2) { setError('Passwords do not match'); return; }
    if (!agreedToPrivacy) { setError('Please agree to the Privacy Notice to create an account.'); return; }
    setBusy(true);
    // Consent is real at this tick, not at whatever moment user_keys finally
    // gets written — stashed here so it survives the gap when email
    // confirmation defers that write to handleRecoverySetup, below.
    stashPendingConsent();
    let data, err;
    try { ({ data, error: err } = await supabase.auth.signUp({ email, password, options:{ emailRedirectTo: CONFIRM_REDIRECT } })); } catch (e) { err = e; }
    setBusy(false);
    if (err) { setError(friendlyAuthError(err)); return; }
    if (!data.session) {
      // Email confirmation required — no session yet, nowhere safe to write
      // key material. Setup resumes on first sign-in instead, above.
      // A card on the sign-in screen rather than a toast: it has to stay put
      // while they go and dig the email out of junk.
      setLanding('sent');
      setScreen('signin');
      return;
    }
    if (setAuthFlowBusy) setAuthFlowBusy(true);
    setScreen('recovery-setup');
    // password intentionally stays in state — it's needed to wrap the data key next
  };

  const handleResend = async () => {
    setBusy(true);
    let err;
    try { ({ error: err } = await supabase.auth.resend({ type: 'signup', email, options:{ emailRedirectTo: CONFIRM_REDIRECT } })); } catch (e) { err = e; }
    setBusy(false);
    if (err) { setError(friendlyAuthError(err)); return; }
    setResent(true);
  };
  // Leaving recovery-word setup: sign the half-made session out so nothing
  // is left in a state where a new key could be written by accident.
  const cancelRecoverySetup = async () => {
    try { await supabase.auth.signOut(); } catch(_) {}
    if (setAuthFlowBusy) setAuthFlowBusy(false);
    // Out of the password-reset flow too, so the next sign-in opens the app.
    if (onRecoveryComplete) onRecoveryComplete();
    setRecoveryWord(''); setRecoveryWord2(''); setWroteItDown(false); setPassword(''); setPassword2(''); setError('');
    setScreen('signin');
  };

  const recoveryNorm = normaliseRecoveryWord(recoveryWord);
  const recoveryTooCommon = RECOVERY_BLOCKLIST.includes(recoveryNorm);
  const recoveryMatches = recoveryWord2.length>0 && normaliseRecoveryWord(recoveryWord2)===recoveryNorm;

  const handleRecoverySetup = async () => {
    setError('');
    if (recoveryNorm.length < RECOVERY_MIN_LENGTH) { setError(`Must be at least ${RECOVERY_MIN_LENGTH} characters`); return; }
    if (recoveryTooCommon) { setError('That word is too easy to guess. Try one of the ideas above.'); return; }
    if (!recoveryMatches) { setError('The two recovery words don\u2019t match'); return; }
    if (!wroteItDown) { setError('Tick the box to confirm you\u2019ve written it down'); return; }
    setBusy(true);
    try {
      const dek = await generateDataKey();
      const passWrap = await wrapDataKey(dek, password, PASSWORD_KDF_ITERATIONS);
      const recWrap  = await wrapDataKey(dek, recoveryNorm, RECOVERY_KDF_ITERATIONS);
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session.user.id;
      // This upsert also fires for an EXISTING account resetting its DEK
      // after losing both password and recovery word ("Continue without my
      // old data", above) — not just genuine first-time sign-up. Only stamp
      // fresh consent when there's no row yet; otherwise keep whatever the
      // account's real original sign-up already recorded, so a DEK reset
      // can't silently overwrite a true consent timestamp with a fabricated
      // "agreed to it right now" one.
      const { data: existingKeyRow } = await supabase.from('user_keys')
        .select('privacy_version, privacy_accepted_at').eq('user_id', uid).maybeSingle();
      const consent = existingKeyRow?.privacy_version
        ? { version: existingKeyRow.privacy_version, acceptedAt: existingKeyRow.privacy_accepted_at }
        : takePendingConsent();
      const { error: err } = await supabase.from('user_keys').upsert({
        user_id: uid,
        wrapped_dek: passWrap.wrapped,
        kek_salt: passWrap.salt,
        kek_iterations: PASSWORD_KDF_ITERATIONS,
        wrapped_dek_recovery: recWrap.wrapped,
        recovery_salt: recWrap.salt,
        recovery_iterations: RECOVERY_KDF_ITERATIONS,
        privacy_version: consent.version,
        privacy_accepted_at: consent.acceptedAt,
      });
      setBusy(false);
      if (err) { setError(friendlyAuthError(err)); return; }
      setPassword(''); setRecoveryWord(''); setRecoveryWord2(''); setWroteItDown(false);
      if (addToast) addToast('Recovery word saved — you\u2019re all set', 'success', null, 4000, 'Ready to go');
      if (setAuthFlowBusy) setAuthFlowBusy(false);
      if (onUnlocked) onUnlocked(dek);
      if (onRecoveryComplete) onRecoveryComplete();
    } catch (e) {
      setBusy(false);
      setError('Something went wrong setting up encryption \u2014 try again');
    }
  };

  // The tap that actually spends the emailed token (see LANDING).
  const handleLinkConfirm = async () => {
    const type = LANDING.tokenType;
    setBusy(true);
    let data, err;
    try { ({ data, error: err } = await supabase.auth.verifyOtp({ token_hash: LANDING.tokenHash, type })); } catch (e) { err = e; }
    setBusy(false);
    // Spent either way; also stops a remount (after a reset) offering it again.
    LANDING.tokenHash = null;
    window.history.replaceState(null, '', window.location.pathname);
    if (type === 'recovery') {
      // On success PASSWORD_RECOVERY fires and the set-new-password screen takes over.
      if (err) setLanding('reset-error');
      return;
    }
    if (err) { setLanding('link-error'); return; }
    const em = data?.user?.email;
    if (em) setEmail(e => e || em);
    setLanding('confirmed');
  };

  const handleForgotRequest = async () => {
    setError('');
    if (!validEmail) { setError('Enter a valid email address'); return; }
    setBusy(true);
    let err;
    try { ({ error: err } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })); } catch (e) { err = e; }
    setBusy(false);
    if (err) { setError(friendlyAuthError(err)); return; }
    setForgotSent(true);
  };

  // Reached after clicking the link in a reset email. Supabase already has
  // a temporary session at this point (see the PASSWORD_RECOVERY handling
  // in the parent) — this just sets the actual new password. The old data
  // key is still wrapped under the OLD password after this succeeds; that's
  // resolved next, in handleRecoveryUnlock.
  const handleSetNewPassword = async () => {
    setError('');
    if (password.length < 8) { setError('Password must be at least 8 characters'); return; }
    if (password !== password2) { setError('Passwords do not match'); return; }
    setBusy(true);
    let err;
    try { ({ error: err } = await supabase.auth.updateUser({ password })); } catch (e) { err = e; }
    setBusy(false);
    if (err) { setError(friendlyAuthError(err)); return; }
    setPassword2('');
    setScreen('recovery-unlock');
    // `password` intentionally stays in state — it's the new password,
    // needed below to re-wrap the data key once the recovery word unlocks it.
  };

  // Unwraps the existing data key via the recovery-word path, then re-wraps
  // that SAME key under the new password. The data key itself never
  // changes here — only which secrets can unwrap it — so nothing already
  // encrypted under it needs touching.
  const handleRecoveryUnlock = async () => {
    setError('');
    setBusy(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session.user.id;
      const { data: keyRow, error: fetchErr } = await supabase.from('user_keys')
        .select('wrapped_dek_recovery, recovery_salt, recovery_iterations')
        .eq('user_id', uid).maybeSingle();
      if (fetchErr || !keyRow) throw new Error('missing key row');
      // Exact text first (words set before matching became forgiving), then
      // the trimmed and normalised forms.
      let dek = null;
      for (const secret of recoveryWordCandidates(recoveryWord)) {
        try { dek = await unwrapDataKey(keyRow.wrapped_dek_recovery, keyRow.recovery_salt, secret, keyRow.recovery_iterations); break; } catch (_) {}
      }
      if (!dek) throw new Error('recovery word did not unlock');
      const newPassWrap = await wrapDataKey(dek, password, PASSWORD_KDF_ITERATIONS);
      const { error: updateErr } = await supabase.from('user_keys').update({
        wrapped_dek: newPassWrap.wrapped,
        kek_salt: newPassWrap.salt,
        kek_iterations: PASSWORD_KDF_ITERATIONS,
      }).eq('user_id', uid);
      if (updateErr) throw updateErr;
      setBusy(false);
      setPassword(''); setRecoveryWord('');
      if (onUnlocked) onUnlocked(dek);
      if (onRecoveryComplete) onRecoveryComplete();
      if (addToast) addToast('Password reset and data unlocked', 'success', null, 4000, 'All set');
    } catch (e) {
      setBusy(false);
      setError('That recovery word didn\u2019t work \u2014 try again, or continue without your old data below.');
    }
  };

  return (
    <div style={AS.page}>
      <div style={AS.cardWrap}>
      <div style={AS.card}>
        {/* Title lives inside the card itself on this screen, rather than
            as a page-level header above it — colours suited to the card's
            white background, unlike the page's dark backdrop. */}
        <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'20px'}}>
          <ClockCashIcon width={26} height={18}/>
          <div style={{display:'flex',flexDirection:'column',lineHeight:1.2,minWidth:0}}>
            <span style={{fontSize:'17px',fontWeight:900,background:'var(--title-grad)',WebkitBackgroundClip:'text',WebkitTextFillColor:'transparent',letterSpacing:'-0.4px',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>Overtime &amp; Shift Tracker</span>
            <span style={{fontSize:'12px',fontWeight:700,color:'var(--quiet)',letterSpacing:'0.2px'}}>by Adam Stephens</span>
          </div>
        </div>

        {screen === 'signin' && landing==='sent' && (
          <>
            <Steps at={2}/>
            <div style={{display:'flex',flexDirection:'column',alignItems:'center',textAlign:'center'}}>
              <div style={{width:'64px',height:'64px',borderRadius:'50%',background:'var(--tint-blue)',display:'flex',alignItems:'center',justifyContent:'center',marginBottom:'14px'}}><Ico n="mail" s={30} c="var(--text-blue-deep)" w={2}/></div>
              <div style={{fontSize:'21px',fontWeight:900,letterSpacing:'-0.5px',marginBottom:'6px'}}>Check your inbox</div>
              <div style={{fontSize:'13px',color:'var(--muted)',lineHeight:1.5,fontWeight:600}}>We've sent a confirmation email to</div>
              <div style={{margin:'8px 0 18px',padding:'8px 14px',borderRadius:'999px',background:'var(--surface-2)',fontSize:'14px',fontWeight:800,color:'var(--ink)',maxWidth:'100%',overflowWrap:'anywhere'}}>{email}</div>
            </div>
            <ol style={{listStyle:'none',margin:'0 0 16px',padding:0,display:'flex',flexDirection:'column',gap:'10px'}}>
              {[['Open the email from ',<b key="b">OT Tracker</b>,'.'],['Tap the ',<b key="b">confirm</b>,' link in it. It opens this app.'],['Tap ',<b key="b">Confirm my email</b>,', then sign in.']].map((t,i)=>(
                <li key={i} style={{display:'flex',gap:'11px',alignItems:'center',fontSize:'13.5px',lineHeight:1.45,fontWeight:600,color:'var(--ink)'}}>
                  <span style={{width:'24px',height:'24px',borderRadius:'50%',background:'var(--accent)',color:'#fff',fontSize:'12px',fontWeight:900,display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>{i+1}</span>
                  <span>{t}</span>
                </li>))}
            </ol>
            <div style={{display:'flex',gap:'9px',alignItems:'flex-start',background:'var(--tint-amber)',borderRadius:'12px',padding:'11px 12px',marginBottom:'18px',fontSize:'12.5px',lineHeight:1.45,fontWeight:600,color:'var(--text-amber-deep)'}}>
              <span style={{flexShrink:0,display:'flex',paddingTop:'1px'}}><Ico n="warn" s={15} c="var(--text-amber-deep)" w={2.4}/></span>
              <span><b>Not there after a few minutes?</b> Check your junk or spam folder.</span>
            </div>
            {error && <div role="alert" style={{...AS.err,margin:'0 0 14px'}}>{error}</div>}
            <button style={AS.btnGhost} disabled={busy} onClick={()=>{ if(!resent) handleResend(); }}>{resent ? 'Sent again ✓' : busy ? 'Sending…' : 'Resend the email'}</button>
            <div style={AS.linkRow}>Wrong address? <button type="button" style={AS.link} onClick={()=>{ setLanding(null); setScreen('signup'); setResent(false); setError(''); }}>Change it</button></div>
            <div style={{...AS.linkRow,marginTop:'8px'}}><button type="button" style={AS.link} onClick={()=>{ setLanding(null); setResent(false); setError(''); }}>Back to sign in</button></div>
          </>
        )}

        {screen === 'signin' && (landing==='confirm-pending' || landing==='reset-pending') && (
          <>
            {landing==='confirm-pending' && <Steps at={2}/>}
            <div style={{display:'flex',flexDirection:'column',alignItems:'center',textAlign:'center'}}>
              <div style={{width:'64px',height:'64px',borderRadius:'50%',background:'var(--tint-blue)',display:'flex',alignItems:'center',justifyContent:'center',marginBottom:'14px'}}><Ico n="mail" s={30} c="var(--text-blue-deep)" w={2}/></div>
              <div style={{fontSize:'21px',fontWeight:900,letterSpacing:'-0.5px',marginBottom:'6px'}}>{landing==='confirm-pending' ? 'Confirm your email' : 'Reset your password'}</div>
              <div style={{fontSize:'13.5px',color:'var(--muted)',lineHeight:1.5,fontWeight:600,marginBottom:'20px',maxWidth:'34ch'}}>{landing==='confirm-pending' ? 'Nearly there. Tap the button below to confirm your email address.' : 'Tap the button below to choose a new password.'}</div>
            </div>
            <button style={{...AS.btn,padding:'16px 0',fontSize:'15.5px',opacity:busy?0.7:1}} disabled={busy} onClick={handleLinkConfirm}>{busy ? 'Checking…' : landing==='confirm-pending' ? 'Confirm my email' : 'Choose a new password'}</button>
            <div style={{fontSize:'11.5px',color:'var(--quiet)',lineHeight:1.5,fontWeight:600,textAlign:'center',marginTop:'12px'}}>This extra tap stops email security scanners using up your link before you do.</div>
          </>
        )}

        {screen === 'signin' && landing!=='sent' && landing!=='confirm-pending' && landing!=='reset-pending' && (
          <>
            {landing==='confirmed' && <Steps at={3}/>}
            {landing==='confirmed' ? (
              <div role="status" style={{display:'flex',gap:'11px',alignItems:'flex-start',background:'var(--tint-green)',borderRadius:'13px',padding:'13px 14px',margin:'-4px 0 18px'}}>
                <div style={{width:'30px',height:'30px',borderRadius:'50%',background:'var(--text-green-deep)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}><Ico n="check" s={16} c="#fff" w={3}/></div>
                <div style={{fontSize:'12.5px',lineHeight:1.5,color:'var(--text-green-deep)',fontWeight:600}}><b style={{display:'block',fontSize:'14px',fontWeight:900}}>Email confirmed</b>Sign in below with the password you just made. Next, you'll choose a recovery word.</div>
              </div>
            ) : landing==='link-error' ? (
              <div role="alert" style={{display:'flex',gap:'11px',alignItems:'flex-start',background:'var(--tint-amber)',borderRadius:'13px',padding:'13px 14px',margin:'-4px 0 18px'}}>
                <div style={{flexShrink:0,display:'flex',paddingTop:'1px'}}><Ico n="warn" s={18} c="var(--text-amber-deep)" w={2.4}/></div>
                <div style={{fontSize:'12.5px',lineHeight:1.5,color:'var(--text-amber-deep)',fontWeight:600}}><b style={{display:'block',fontSize:'14px',fontWeight:900}}>That link has expired or was already used</b>Sign in below. If your email still needs confirming, you can send a fresh link from there.</div>
              </div>
            ) : landing==='reset-error' ? (
              <div role="alert" style={{display:'flex',gap:'11px',alignItems:'flex-start',background:'var(--tint-amber)',borderRadius:'13px',padding:'13px 14px',margin:'-4px 0 18px'}}>
                <div style={{flexShrink:0,display:'flex',paddingTop:'1px'}}><Ico n="warn" s={18} c="var(--text-amber-deep)" w={2.4}/></div>
                <div style={{fontSize:'12.5px',lineHeight:1.5,color:'var(--text-amber-deep)',fontWeight:600}}><b style={{display:'block',fontSize:'14px',fontWeight:900}}>That reset link's no longer valid</b>Reset links only work once, for a limited time. Tap Forgot password below to get a new one.</div>
              </div>
            ) : (
              <div style={{fontSize:'13px',color:'var(--muted)',fontWeight:600,lineHeight:1.5,margin:'-8px 0 16px'}}>Track overtime, PA and TOIL, and see what you'll take home.</div>
            )}
            <label htmlFor="as-email" style={AS.label}>Email</label>
            <input id="as-email" style={AS.input} type="email" placeholder="you@example.com" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email"/>
            <label htmlFor="as-pass" style={AS.label}>Password</label>
            <input id="as-pass" style={AS.input} type="password" placeholder="Your password" value={password} onChange={e=>setPassword(e.target.value)} onKeyDown={e=>{ if(e.key==='Enter') handleSignIn(); }} autoComplete="current-password"/>
            {error && <div role="alert" style={AS.err}>{error}</div>}
            {needsConfirm && <div style={{margin:'-6px 0 14px',fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>{resent ? 'Sent. Check your inbox, and your junk folder for an email from OT Tracker.' : <button type="button" style={AS.link} onClick={handleResend} disabled={busy}>Resend the confirmation email</button>}</div>}
            <button style={{...AS.btn,opacity:busy?0.7:1}} disabled={busy} onClick={handleSignIn}>{busy?'Signing in…':'Sign in'}</button>
            {landing!=='confirmed' && <>
            <div style={AS.divider}>or</div>
            <button style={AS.btnGhost} onClick={()=>{ setScreen('signup'); setError(''); setNeedsConfirm(false); }}>Create an account</button>
            </>}
            <div style={AS.linkRow}><button type="button" style={AS.link} onClick={()=>{ setScreen('forgot'); setError(''); setForgotSent(false); setNeedsConfirm(false); }}>Forgot password?</button></div>
            <div style={{...AS.linkRow,fontSize:'11.5px',fontWeight:600,marginTop:'10px'}}>Need help? {SUPPORT_EMAIL}</div>
          </>
        )}

        {screen === 'signup' && (
          <>
            <Steps at={1}/>
            <label htmlFor="as-su-email" style={AS.label}>Email</label>
            <input id="as-su-email" style={AS.input} type="email" placeholder="you@example.com" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email"/>
            {/* Work email systems (the Met's included) tend to quarantine the
                confirmation email, leaving the account stuck at "waiting for
                verification". Nudge people to a personal address, and say it
                louder once a police.uk address is typed. */}
            {(()=>{ const work = /@([a-z0-9-]+\.)*police\.uk\s*$/i.test(email);
              return <div role={work?'alert':undefined} style={{display:'flex',gap:'8px',alignItems:'flex-start',margin:'-6px 0 14px',padding:work?'10px 12px':0,borderRadius:'11px',background:work?'var(--tint-amber)':'transparent',fontSize:'12px',lineHeight:1.45,fontWeight:600,color:work?'var(--text-amber-deep)':'var(--muted)'}}>
                {work&&<span style={{flexShrink:0,display:'flex',paddingTop:'1px'}}><Ico n="warn" s={15} c="var(--text-amber-deep)" w={2.4}/></span>}
                <span>{work?<><b style={{display:'block',fontWeight:900}}>Use a personal email if you can</b>Police work email often blocks our confirmation email, so it may never arrive. A personal address (Gmail, iCloud, Outlook) works best.</>:'Use a personal email if you can. Work email often blocks the confirmation email.'}</span>
              </div>; })()}
            <label htmlFor="as-su-pass" style={AS.label}>Password</label>
            <input id="as-su-pass" style={AS.input} type="password" placeholder="At least 8 characters" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password"/>
            <label htmlFor="as-su-pass2" style={AS.label}>Confirm password</label>
            <input id="as-su-pass2" style={AS.input} type="password" placeholder="Type it again" value={password2} onChange={e=>setPassword2(e.target.value)} autoComplete="new-password"/>
            <div style={AS.note}>
              <span>↻</span>
              <span><b>After confirming your email, you'll choose a recovery word.</b> It protects your data if you ever forget your password.</span>
            </div>
            <label style={{display:'flex',alignItems:'flex-start',gap:'9px',marginBottom:'14px',cursor:'pointer'}}>
              <input type="checkbox" checked={agreedToPrivacy} onChange={e=>setAgreedToPrivacy(e.target.checked)} style={{marginTop:'2px',flexShrink:0,width:'16px',height:'16px',accentColor:'var(--accent)',cursor:'pointer'}}/>
              <span style={{fontSize:'12.5px',color:'var(--muted)',lineHeight:1.5,fontWeight:600}}>I've read the <button type="button" style={AS.link} onClick={e=>{ e.preventDefault(); setShowPrivacyNotice(true); }}>Privacy Notice</button> and agree to my data being processed as described.</span>
            </label>
            {error && <div role="alert" style={AS.err}>{error}</div>}
            <button style={{...AS.btn,opacity:busy?0.7:1}} disabled={busy} onClick={handleSignUp}>{busy?'Creating…':'Create account'}</button>
            <div style={AS.linkRow}>Already have an account? <button type="button" style={AS.link} onClick={()=>{ setScreen('signin'); setError(''); }}>Sign in</button></div>
          </>
        )}

        {screen === 'recovery-setup' && (
          <>
            <Steps at={3}/>
            <div style={{fontSize:'19px',fontWeight:900,letterSpacing:'-0.5px',marginBottom:'6px'}}>Save your recovery word</div>
            <div style={{fontSize:'13px',color:'var(--muted)',lineHeight:1.5,marginBottom:'18px',fontWeight:600}}>If you ever forget your password, this word is the only other way back into your data. Nobody else has a copy of it — not even us.</div>

            <div style={{background:'var(--surface-2)',borderRadius:'13px',padding:'12px 14px',marginBottom:'16px'}}>
              <div style={{fontSize:'12.5px',fontWeight:900,color:'var(--ink)',marginBottom:'7px'}}>Ideas that work well</div>
              <ul style={{margin:0,padding:0,listStyle:'none',display:'flex',flexDirection:'column',gap:'5px'}}>
                {[['A first pet plus a year','biscuit1998'],['A first car plus a street','fiestaelmroad'],['Three random words','kettle moss orbit']].map(([t,eg])=>(
                  <li key={t} style={{display:'flex',flexWrap:'wrap',justifyContent:'space-between',columnGap:'10px',fontSize:'12.5px',lineHeight:1.4,fontWeight:600,color:'var(--muted)'}}>
                    <span>{t}</span><span style={{color:'var(--quiet)',whiteSpace:'nowrap'}}>e.g. <b style={{fontWeight:800,color:'var(--muted)'}}>{eg}</b></span>
                  </li>))}
              </ul>
              <div style={{fontSize:'11.5px',fontWeight:600,color:'var(--quiet)',marginTop:'8px',lineHeight:1.4}}>Don't use the examples above. Capitals don't matter.</div>
            </div>

            <label htmlFor="as-rw" style={AS.label}>Your recovery word</label>
            <div style={{position:'relative'}}>
              <input id="as-rw" style={{...AS.input,paddingRight:'78px'}} type={showRecovery?'text':'password'} placeholder="Type your recovery word" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={recoveryWord} onChange={e=>setRecoveryWord(e.target.value)}/>
              <button type="button" onClick={()=>setShowRecovery(v=>!v)} aria-label={showRecovery?'Hide recovery word':'Show recovery word'} style={{position:'absolute',right:'8px',top:'6px',height:'34px',display:'flex',alignItems:'center',gap:'5px',padding:'0 9px',border:'none',borderRadius:'9px',background:'transparent',color:'var(--muted)',fontFamily:'inherit',fontSize:'12px',fontWeight:800,cursor:'pointer'}}><Ico n={showRecovery?'eye-off':'eye'} s={16} c="var(--muted)" w={2.2}/>{showRecovery?'Hide':'Show'}</button>
            </div>
            <label htmlFor="as-rw2" style={AS.label}>Type it again</label>
            <input id="as-rw2" style={AS.input} type={showRecovery?'text':'password'} placeholder="The same word" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={recoveryWord2} onChange={e=>setRecoveryWord2(e.target.value)}/>
            {(()=>{ const rows=[
                [recoveryNorm.length>=RECOVERY_MIN_LENGTH, `At least ${RECOVERY_MIN_LENGTH} characters`, recoveryNorm.length>0&&recoveryNorm.length<RECOVERY_MIN_LENGTH ? `${RECOVERY_MIN_LENGTH-recoveryNorm.length} more to go` : ''],
                [recoveryNorm.length>0 && !recoveryTooCommon, 'Not an obvious word', recoveryTooCommon ? 'Too easy to guess. Try one of the ideas above.' : ''],
                [recoveryMatches, 'Both boxes match', recoveryWord2.length>0 && !recoveryMatches ? 'Not matching yet' : ''],
              ];
              return <ul aria-live="polite" style={{listStyle:'none',margin:'-4px 0 16px',padding:0,display:'flex',flexDirection:'column',gap:'6px'}}>
                {rows.map(([ok,t,why])=>{ const bad=!!why&&!ok&&t!=='At least '+RECOVERY_MIN_LENGTH+' characters';
                  return <li key={t} style={{display:'flex',alignItems:'center',gap:'8px',fontSize:'12.5px',fontWeight:700,color:ok?'var(--text-green-deep)':bad?'var(--text-red-deep)':'var(--quiet)'}}>
                    <span style={{width:'18px',height:'18px',borderRadius:'50%',flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',background:ok?'var(--text-green-deep)':'transparent',border:ok?'none':`1.5px solid ${bad?'var(--text-red-deep)':'var(--border)'}`}}>{ok&&<Ico n="check" s={11} c="#fff" w={3.4}/>}</span>
                    <span>{t}{why&&!ok&&<span style={{fontWeight:600}}> · {why}</span>}</span>
                  </li>; })}
              </ul>; })()}
            <label style={{display:'flex',alignItems:'flex-start',gap:'9px',marginBottom:'14px',cursor:'pointer'}}>
              <input type="checkbox" checked={wroteItDown} onChange={e=>setWroteItDown(e.target.checked)} style={{marginTop:'2px',flexShrink:0,width:'16px',height:'16px',accentColor:'var(--accent)',cursor:'pointer'}}/>
              <span style={{fontSize:'12.5px',color:'var(--muted)',lineHeight:1.5,fontWeight:600}}><b style={{color:'var(--ink)'}}>I've written it down somewhere safe.</b> If I lose both it and my password, my data can't be recovered.</span>
            </label>
            {error && <div role="alert" style={AS.err}>{error}</div>}

            <button style={{...AS.btn,opacity:busy?0.7:1,marginTop:'4px'}} disabled={busy} onClick={handleRecoverySetup}>{busy?'Saving…':'Save and continue'}</button>
            <div style={AS.linkRow}><button type="button" style={AS.link} disabled={busy} onClick={cancelRecoverySetup}>Cancel and sign out</button></div>
          </>
        )}

        {screen === 'forgot' && !forgotSent && (
          <>
            <div style={{fontSize:'19px',fontWeight:900,letterSpacing:'-0.5px',marginBottom:'6px'}}>Reset your password</div>
            <div style={{fontSize:'13px',color:'var(--muted)',lineHeight:1.5,marginBottom:'18px',fontWeight:600}}>We'll email you a secure link to set a new password.</div>
            <label htmlFor="as-fp-email" style={AS.label}>Email</label>
            <input id="as-fp-email" style={AS.input} type="email" placeholder="you@example.com" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email"/>
            {error && <div role="alert" style={AS.err}>{error}</div>}
            <button style={{...AS.btn,opacity:busy?0.7:1}} disabled={busy} onClick={handleForgotRequest}>{busy?'Sending…':'Send reset link'}</button>
            <div style={AS.linkRow}><button type="button" style={AS.link} onClick={()=>{ setScreen('signin'); setError(''); }}>Back to sign in</button></div>
          </>
        )}

        {screen === 'forgot' && forgotSent && (
          <>
            <div style={{fontSize:'19px',fontWeight:900,letterSpacing:'-0.5px',marginBottom:'6px'}}>Check your email</div>
            <div style={{fontSize:'13px',color:'var(--muted)',lineHeight:1.5,marginBottom:'18px',fontWeight:600}}>A reset link's on its way to {email}. Follow it to set a new password. Not there? Check your junk folder for an email from OT Tracker.</div>
            <button style={AS.btnGhost} onClick={()=>{ setScreen('signin'); setError(''); setForgotSent(false); }}>Back to sign in</button>
          </>
        )}

        {screen === 'set-new-password' && (
          <>
            <div style={{fontSize:'19px',fontWeight:900,letterSpacing:'-0.5px',marginBottom:'6px'}}>Set a new password</div>
            <div style={{fontSize:'13px',color:'var(--muted)',lineHeight:1.5,marginBottom:'18px',fontWeight:600}}>Choose a new password for your account.</div>
            <label htmlFor="as-np" style={AS.label}>New password</label>
            <input id="as-np" style={AS.input} type="password" placeholder="At least 8 characters" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password"/>
            <label htmlFor="as-np2" style={AS.label}>Confirm new password</label>
            <input id="as-np2" style={AS.input} type="password" placeholder="Type it again" value={password2} onChange={e=>setPassword2(e.target.value)} autoComplete="new-password"/>
            {error && <div role="alert" style={AS.err}>{error}</div>}
            <button style={{...AS.btn,opacity:busy?0.7:1}} disabled={busy} onClick={handleSetNewPassword}>{busy?'Saving…':'Set new password'}</button>
          </>
        )}

        {screen === 'recovery-unlock' && (
          <>
            <div style={{fontSize:'19px',fontWeight:900,letterSpacing:'-0.5px',marginBottom:'6px'}}>Unlock your existing data</div>
            <div style={{fontSize:'13px',color:'var(--muted)',lineHeight:1.5,marginBottom:'18px',fontWeight:600}}>Your password's changed, so enter your recovery word to unlock your shifts and TOIL. You'll only need to do this once.</div>
            <label htmlFor="as-ru" style={AS.label}>Recovery word</label>
            <input id="as-ru" style={AS.input} type="text" placeholder="Enter your recovery word" autoComplete="off" autoCapitalize="off" spellCheck={false} value={recoveryWord} onChange={e=>setRecoveryWord(e.target.value)}/>
            {error && <div role="alert" style={AS.err}>{error}</div>}
            <button style={{...AS.btn,opacity:busy?0.7:1}} disabled={busy} onClick={handleRecoveryUnlock}>{busy?'Unlocking…':'Unlock my data'}</button>
            <div style={AS.linkRow}><button type="button" style={AS.link} onClick={()=>setNoRecoveryWarning(true)}>I don't have my recovery word</button></div>
            {noRecoveryWarning && (
              <div style={{marginTop:'12px'}}>
                <div style={{fontSize:'11.5px',color:'var(--text-red-deep)',lineHeight:1.5,fontWeight:700,marginBottom:'10px'}}>Without it, your existing shifts and TOIL can't be recovered by anyone. You can continue and set up a fresh recovery word, but everything logged before this reset will be gone for good.</div>
                <button style={AS.btnGhost} onClick={()=>{ setError(''); setRecoveryWord(''); setRecoveryWord2(''); setWroteItDown(false); setNoRecoveryWarning(false); setScreen('recovery-setup'); }}>Continue without my old data</button>
              </div>
            )}
          </>
        )}

      </div>
      </div>
      {/* This screen is an early return out of App() itself (logged-out /
          mid-auth), before App's own <ToastStack> ever mounts — without a
          copy here, any toast fired while on this screen (e.g. the "a new
          version is ready" PWA-update prompt) would silently queue into
          state with nothing rendering it, and never be seen. */}
      <ToastStack toasts={toasts} onDismiss={dismissToast} isWide={isWide}/>
      {showPrivacyNotice && <PrivacyNotice brass="var(--accent)" onClose={()=>setShowPrivacyNotice(false)}/>}
    </div>
  );
}


// ─── app ──────────────────────────────────────────────────────────────────────
export default function App() {
  const todayStr      = localDateStr();
  // Pay months are worked out when the app opens. If it's left open (or
  // resumed from the background) into a new pay year, reload so every
  // screen moves to the new year's months.
  useEffect(()=>{
    const check = () => { if (getFYStartYearFor(localDateStr()) !== CURRENT_FY_YEAR) window.location.reload(); };
    const onVis = () => { if (document.visibilityState==='visible') check(); };
    document.addEventListener('visibilitychange', onVis);
    const t = setInterval(check, 60*1000);
    return () => { document.removeEventListener('visibilitychange', onVis); clearInterval(t); };
  },[]);
  const currPeriodIdx = PAY_PERIODS.findIndex(p=>todayStr>=p.start&&todayStr<=p.end);

  // The Android home-screen shortcut (manifest.json) launches with
  // ?shortcut=log so it can open straight onto Log Overtime — the one
  // thing people actually open this app to do most — instead of always
  // landing on Home first. iOS has no equivalent (Safari doesn't support
  // manifest shortcuts at all), so this only ever fires on Android.
  const [tab,          setTabRaw]       = useState(()=>
    new URLSearchParams(window.location.search).get('shortcut')==='log' ? 'add' : 'dashboard'
  );
  // ── page transitions ────────────────────────────────────────────────────
  // Every tab change goes through here. Desktop glides (the old page drifts
  // out as the new one glides in), phones swipe (full-width, both pages
  // moving together). Both use the View Transitions API: the browser
  // snapshots the old page, React renders the new one synchronously inside
  // the callback (flushSync), and CSS keyed on html[data-tx] animates the
  // two snapshots. Browsers without the API, or with reduced motion on,
  // just switch, with the small nudge entrance (tabAnimClass below).
  const tabNowRef = useRef(tab); tabNowRef.current = tab;
  const setTab = useCallback((next) => {
    const from = tabNowRef.current;
    const to = typeof next === 'function' ? next(from) : next;
    if (to === from) return;
    const style = layoutFor(screenSize().w, screenSize().h).isWide ? 'glide' : 'swipe';
    const vt = typeof document !== 'undefined' && document.startViewTransition && !prefersReducedMotion();
    if (!vt) { setTabRaw(to); return; }
    const root = document.documentElement;
    const a = NAV_TABS.findIndex(t=>t.id===from), b = NAV_TABS.findIndex(t=>t.id===to);
    root.dataset.tx = style;
    root.dataset.txDir = b < a ? 'back' : 'fwd';
    tabNowRef.current = to;
    try {
      const tr = document.startViewTransition(() => { flushSync(() => setTabRaw(to)); });
      tr.finished.finally(() => { if (root.dataset.tx === style) { delete root.dataset.tx; delete root.dataset.txDir; } });
    } catch (_) { delete root.dataset.tx; delete root.dataset.txDir; setTabRaw(to); }
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('shortcut')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);
  // ── directional tab-switch entrance ─────────────────────────────────────
  // Bottom-nav taps already have a sense of direction (the sliding pill),
  // but the tab content itself just cut-and-faded regardless of which way
  // you navigated. Reading which side of NAV_TABS the new tab sits on
  // relative to the one you were just on gives the incoming tab a matching
  // left/right entrance instead of the generic one every other reveal in
  // the app uses. Deliberately entrance-only, same call as the accordions —
  // the outgoing tab still just unmounts, rather than restructuring all six
  // tabs to stay mounted through their own exit animation for a fuller
  // two-panel slide.
  // Computed (and locked in) during render rather than via a ref updated
  // in an effect — an effect-based ref update races every other thing in
  // this component that re-renders shortly after a tab switch (the
  // useCountUp tweens on Dashboard alone fire a dozen re-renders in the
  // 700ms after mount), which would silently overwrite fi-right/fi-left
  // back to plain fi mid-animation. Guarding on tab !== tabAnimState.tab
  // means this only ever recomputes on an actual tab change, and then
  // holds steady through every re-render that follows until the next one.
  const [tabAnimState, setTabAnimState] = useState({ forTab: tab, cls: 'fi' });
  if (tab !== tabAnimState.forTab) {
    const newIdx = NAV_TABS.findIndex(t=>t.id===tab);
    const oldIdx = NAV_TABS.findIndex(t=>t.id===tabAnimState.forTab);
    const nudge = newIdx===oldIdx ? 'fi' : (newIdx>oldIdx ? 'fi-right' : 'fi-left');
    // A running view transition animates the whole page itself, so the tab
    // gets no entrance of its own; a plain switch (no data-tx) gets the nudge.
    const vtRunning = typeof document !== 'undefined' && document.documentElement.dataset.tx;
    setTabAnimState({ forTab: tab, cls: vtRunning ? '' : nudge });
  }
  const tabAnimClass = tabAnimState.cls;
  const [entries,      setEntries]      = useState(()=>migrateEntries(dualRead(KEYS.entries,[])));
  const [toilTaken,    setToilTaken]    = useState(()=>cleanToilTaken(dualRead(KEYS.toilTaken,[])));
  const [settings,     setSettings]     = useState(()=>migrateSettings(dualRead(KEYS.settings,null)));
  const [expanded,     setExpanded]     = useState(null);
  const [payslipModalOpen, setPayslipModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState(null); // null (choosing) | 'pdf' | 'csv'
  const [payslipMode, setPayslipMode] = useState('period'); // 'period' | 'custom' | 'financialYear'
  const [payslipPeriodIdx, setPayslipPeriodIdx] = useState(null);
  const [payslipFYYear, setPayslipFYYear] = useState(null); // calendar FY-start-year selected in 'financialYear' export mode
  const [payslipStart, setPayslipStart] = useState('');
  const [payslipEnd, setPayslipEnd] = useState('');
  const [payslipPreview, setPayslipPreview] = useState(null); // { start, end, label, data } | null
  const [sanitiseNotes, setSanitiseNotes] = useState(true); // blank the Notes column on CSV export by default — safer given notes may hold operationally sensitive detail
  // 'light' | 'dark' | 'system' — 'system' means no data-theme attribute at
  // all, so the plain CSS prefers-color-scheme rule in index.html drives it
  // (and keeps following the OS live, no listener needed here).
  // A saved theme that's since been removed (Terminal) falls back to Auto.
  // Apple-Inspired was reworked into Corporate, so a saved 'apple' carries over,
  // and Heather was replaced by Energy, so a saved 'heather' does too.
  const [themeMode, setThemeMode] = useState(()=>{ let v = dualRead(KEYS.themeMode,'system'); if (v==='apple') v='corporate'; if (v==='heather') v='energy'; if (v==='tycoon') v='tube'; if (!THEME_IDS.includes(v)) return 'system';
    // A seasonal theme whose season has ended hands back whatever the
    // person was using before they picked it (or Auto).
    if (!themeInSeason(v)) { const prev = preSeasonTheme(); return prev && THEME_IDS.includes(prev) && !SEASONAL_THEMES[prev] && themeInSeason(prev) ? prev : 'system'; }
    return v; });
  // Persist a season-end revert straight away, so the seasonal theme doesn't
  // quietly come back on next year's first day.
  useEffect(()=>{ if (dualRead(KEYS.themeMode,'system')!==themeMode) dualWrite(KEYS.themeMode, themeMode); },[]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    if(themeMode==='system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', themeMode);
  },[themeMode]);
  // Theme picks are stamped in server time (this device's clock plus its
  // measured offset), so a phone or PC whose clock is out can't make an old
  // pick look newer than one made since on another device.
  const clockOffsetRef = useRef(Number(dualRead(KEYS.clockOffset,0)) || 0);
  const serverNowMs = () => Date.now() + clockOffsetRef.current;
  const setTheme = v => { if (SEASONAL_THEMES[v] && !SEASONAL_THEMES[themeMode]) rememberPreSeasonTheme(themeMode); setThemeMode(v); dualWrite(KEYS.themeMode, v); setSettings(s => ({ ...s, theme:v, themeAt:serverNowMs() })); };
  // The theme travels with the (synced) settings: a sign-in on another
  // device brings the last theme picked. A seasonal theme out of season is
  // left alone, as on this device.
  useEffect(()=>{
    const t = settings.theme;
    // Only a theme someone actually picks is synced. (Copying each device's
    // current theme in on open made that copy look like a fresh local edit,
    // so the device ignored the theme picked elsewhere and pushed its own
    // back over it.)
    if (!t) return;
    if (t === themeMode || !THEME_IDS.includes(t) || !themeInSeason(t)) return;
    if (SEASONAL_THEMES[t] && !SEASONAL_THEMES[themeMode]) rememberPreSeasonTheme(themeMode);
    setThemeMode(t); dualWrite(KEYS.themeMode, t);
  },[settings.theme]); // eslint-disable-line react-hooks/exhaustive-deps
  // One-off "Festive is here" pop-up, once per season, never switching on
  // its own: the person chooses.
  const [festiveNotice, setFestiveNotice] = useState(false);
  useEffect(()=>{
    if (!themeInSeason('festive') || themeMode==='festive' || seasonNoticeSeen(seasonKey('festive'))) return;
    const t = setTimeout(()=>setFestiveNotice(true), 1200);
    return () => clearTimeout(t);
  },[]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeFestiveNotice = tryIt => { markSeasonNoticeSeen(seasonKey('festive')); setFestiveNotice(false); if (tryIt) setTheme('festive'); };
  // The same for Lucha Libre in January: a pop-up the first time the app is
  // opened in its season, pointing to Specials. Never switches theme itself.
  const [luchaNotice, setLuchaNotice] = useState(false);
  useEffect(()=>{
    if (!themeInSeason('lucha') || themeMode==='lucha' || seasonNoticeSeen(seasonKey('lucha'))) return;
    const t = setTimeout(()=>setLuchaNotice(true), 1200);
    return () => clearTimeout(t);
  },[]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeLuchaNotice = tryIt => { markSeasonNoticeSeen(seasonKey('lucha')); setLuchaNotice(false); if (tryIt) setTheme('lucha'); };
  // Mind the Gap: one interchange station per tab. The tab's lead card
  // (first sizeable card in the content area) is tagged data-station so
  // CSS can draw a black line across its top meeting its side stripe, with
  // a station circle on the corner. Home skips it: its hero already has
  // its own junction. Re-tagged as tabs and views re-render.
  useEffect(()=>{
    const clear = () => document.querySelectorAll('[data-station]').forEach(el=>el.removeAttribute('data-station'));
    if (themeMode !== 'tube') { clear(); return; }
    let raf = 0;
    const tag = () => {
      raf = 0;
      const cards = [...document.querySelectorAll('[style*="background: var(--surface)"]')]
        .filter(el => !el.closest('.app-header,.app-nav,.app-sidebar,[role="dialog"]') && el.offsetParent && el.getBoundingClientRect().height >= 80);
      // A blue hero standing on its own (Awaits) is the junction itself;
      // otherwise the tab's lead card is.
      const hero = [...document.querySelectorAll('[style*="background: var(--navy)"]')]
        .find(el => !el.closest('.app-header,.app-nav,.app-sidebar,[role="dialog"]') && el.offsetParent && el.getBoundingClientRect().height >= 80 && !el.parentElement?.closest('[style*="background: var(--surface)"]'));
      const lead = cards.find(el => !el.parentElement?.closest('[style*="background: var(--surface)"]'));
      const pick = hero || (lead && !lead.querySelector(':scope > [style*="background: var(--navy)"]') ? lead : null);
      document.querySelectorAll('[data-station]').forEach(el => { if (el !== pick) el.removeAttribute('data-station'); });
      if (pick) { const kind = pick===hero ? 'hero' : 'card'; if (pick.getAttribute('data-station')!==kind) pick.setAttribute('data-station',kind); }
    };
    // Settles for a moment after the page stops changing rather than
    // re-scanning on every frame of every change (typing, ticking timers).
    const schedule = () => { if (raf) clearTimeout(raf); raf = setTimeout(tag, 120); };
    schedule();
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList:true, subtree:true });
    return () => { mo.disconnect(); if (raf) clearTimeout(raf); clear(); };
  },[themeMode]);
  const THEME = THEME_PALETTES[themeMode] || THEME_PALETTES.classic;
  const BRASS = THEME.brass;

  // ── Android's status bar follows theme-color, and it's a solid colour
  // (not translucent like iOS's), so a value that's only ever right for one
  // theme leaves a mismatched stripe above the header in the other one.
  // Keeps it in sync with themeMode, including 'system' — where it has to
  // watch prefers-color-scheme itself, since nothing else in the app does. ──
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    const LIGHT = '#ffffff', DARK = '#111c2e';
    const apply = () => {
      const dark = themeMode==='dark' || (themeMode==='system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      meta.setAttribute('content', dark ? DARK : LIGHT);
    };
    apply();
    if (themeMode!=='system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode]);

  const [defaultBreakdownView, setDefaultBreakdownView] = useState(()=>dualRead(KEYS.defaultBreakdownView,'calendar'));
  const [breakdownView, setBreakdownView] = useState(()=>dualRead(KEYS.defaultBreakdownView,'calendar')); // 'list' | 'calendar' | 'compact' | 'sheet' (Old School)
  const [calPeriodIdx, setCalPeriodIdx] = useState(null); // set to currPeriodIdx on first render
  const [selectedCalDay, setSelectedCalDay] = useState(null);
  const [confirmCreateDay, setConfirmCreateDay] = useState(null);
  const [focusEntryId, setFocusEntryId] = useState(null);
  const [focusCarmsToggle, setFocusCarmsToggle] = useState(false);

  // Which period group in CARMS Outstanding should scroll into view and
  // pulse, set when jumping there from a "CARMS & PSOP pending" panel in
  // Summary — same scroll-and-fade pattern as focusEntryId/focusCarmsToggle.
  const [pulsePeriodIdx, setPulsePeriodIdx] = useState(null);
  const [editing,      setEditing]      = useState(null);
  const [wipeConf,     setWipeConf]     = useState(false);
  const [wipingData,   setWipingData]   = useState(false);
  const [deleteAcctConf, setDeleteAcctConf] = useState(false);
  const [deleteAcctTyped, setDeleteAcctTyped] = useState('');
  const [deletingAcct, setDeletingAcct] = useState(false);
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [changingPw, setChangingPw] = useState(false);
  const [changePwError, setChangePwError] = useState('');
  const [confirmDel,   setConfirmDel]   = useState(null);
  const [toasts,       setToasts]       = useState([]);
  const [savedBadge,   setSavedBadge]   = useState(false);
  const [session,      setSession]      = useState(null);
  const [authLoading,  setAuthLoading]  = useState(true);
  // The actual Supabase client — null until the dynamically-imported
  // module resolves and creates it (or forever, if hasSupabaseConfig is
  // false). Kept as state rather than a module-level constant so the
  // ~large @supabase/supabase-js package becomes its own chunk instead of
  // bundled into the one every visitor's JS engine parses before first
  // paint. The auth-session effect below is the only thing that needs to
  // know the difference between "still loading" and "not configured" —
  // everywhere else already treats a null supabase as "nothing to do
  // here yet", which holds either way.
  const [supabase, setSupabase] = useState(null);
  useEffect(() => {
    if (!hasSupabaseConfig) return;
    let cancelled = false;
    import('@supabase/supabase-js').then(({ createClient }) => {
      if (cancelled) return;
      setSupabase(createClient(supabaseUrl, supabaseAnonKey));
    });
    return () => { cancelled = true; };
  }, []);
  const [dataKey,      setDataKey]      = useState(null); // unwrapped CryptoKey, in memory only, never persisted
  const [manualSyncing, setManualSyncing] = useState(false);
  // What this device has changed that hasn't reached the cloud yet, worked
  // out after every push and pull. Shown by the Sync buttons and checked
  // before signing out, since signing out clears this device.
  const [unsynced, setUnsynced] = useState([]);
  const [syncJustSucceeded, setSyncJustSucceeded] = useState(false);
  // Epoch ms of the last successful sync of any kind — manual, initial
  // catch-up pull, realtime reconnect, or a routine background push
  // triggered by editing an entry. Persisted so "Synced 4 minutes ago"
  // survives a reload rather than reverting to "never" every time the app
  // opens. Deliberately a plain timestamp rather than trying to track
  // "fully in sync" as a boolean — a background push succeeding is a real,
  // true fact worth showing even while another table's pull is mid-flight.
  const [lastSyncedAt, setLastSyncedAt] = useState(()=>dualRead(KEYS.lastSyncedAt, null));
  const markSynced = useCallback(() => {
    const now = Date.now();
    setLastSyncedAt(now);
    dualWrite(KEYS.lastSyncedAt, now);
  }, []);
  // Briefly shows the Save button as a checkmark before handing off to
  // handleSave's own navigation (which switches tabs immediately) — the
  // navigation is delayed by the same amount so the confirmation is
  // actually seen rather than replaced before it can render.
  const [justSaved, setJustSaved] = useState(false);

  // Width-based desktop detection — 960px chosen as "narrow laptop and up",
  // matching what the reviewed mockups were built against. This is purely
  // presentational: it changes which shell renders (sidebar vs the
  // existing mobile chrome), never the underlying tab/data logic, which
  // stays identical either way.
  // isWide also covers phones/tablets rotated to landscape — without this,
  // a phone in landscape stays under the 960px desktop threshold and just
  // shows the narrow 430px mobile column centred in a lot of empty grey
  // space either side, rather than actually using the width it has.
  // The landscape carve-out used to fire from 650px — but the wide shell
  // itself (fixed 250px sidebar, and until it was removed a fixed 320px
  // "at a glance" panel, neither of which shrank) genuinely needed close to the full 960px before
  // there's anything usable left for the middle column. Below that, main
  // content was measured as narrow as 108px wide, with real numbers
  // clipped mid-figure. 900px is the verified floor — confirmed clean on
  // Home/Summary/Settings at 900-950px, still visibly cramped at 850px
  // and clipped outright below that — so the carve-out now only kicks in
  // where the layout actually has room, rather than 300+px earlier.
  // Unfolded foldables (Galaxy Z Fold, a folding iPhone) in landscape are
  // roughly 830 x 750 in CSS pixels: under 900 wide, but nearly square and
  // far taller than a phone on its side (about 390-430 tall). The last
  // clause gives them the desktop layout from 720 wide when the screen is
  // also at least 600 tall; checked clean at 832 x 750 on Home, Summary
  // (Shifts, Old School) and Log Overtime. Ordinary phones in landscape
  // are too short to match it, so nothing changes for them.
  const [layout, setLayout] = useState(()=>{ if (typeof window==='undefined') return { isWide:false, tabletP:false }; const { w, h } = screenSize(); return layoutFor(w, h); });
  const { isWide, tabletP } = layout;
  // Rotating or unfolding a phone doesn't always send a resize, and on
  // iPhones the one it sends can arrive before the screen has its new size.
  // So every sign of a change is listened for, and the size is read again
  // over the next moment until it settles. The layout only changes state
  // when it actually differs, so the extra checks cost nothing.
  useEffect(()=>{
    const apply = () => { const { w, h } = screenSize(); const next = layoutFor(w, h); setLayout(cur => cur.isWide===next.isWide && cur.tabletP===next.tabletP ? cur : next); };
    let timers = [];
    const check = () => {
      apply();
      requestAnimationFrame(apply);
      timers.forEach(clearTimeout);
      timers = [120, 350, 700, 1200, 2000].map(ms => setTimeout(apply, ms));
    };
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', onVisible);
    window.visualViewport?.addEventListener('resize', check);
    screen.orientation?.addEventListener?.('change', check);
    const mq = window.matchMedia?.('(orientation: portrait)');
    mq?.addEventListener?.('change', check);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null;
    ro?.observe(document.documentElement);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', onVisible);
      window.visualViewport?.removeEventListener('resize', check);
      screen.orientation?.removeEventListener?.('change', check);
      mq?.removeEventListener?.('change', check);
      ro?.disconnect();
    };
  },[]);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  // Leaving an edit of a saved shift with changes asks first; holds where
  // the person was heading so Discard can carry on there.
  const [discardAsk, setDiscardAsk] = useState(null);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  // A backup file that's been read and checked, waiting for the person to
  // confirm on the restore card (which shows its date and numbers).
  const [pendingRestore, setPendingRestore] = useState(null);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [showBackupReminder, setShowBackupReminder] = useState(false);
  const [showFYRollover, setShowFYRollover] = useState(false);
  // Which of the two dismissible top banners is mid-exit — 'backup' | 'fy' |
  // null. The show* flag above flips off immediately (nothing else reads it
  // once dismissed), but this keeps the banner on screen for one more beat
  // so .banner-collapsing can play instead of the row's height (and
  // everything below it) just snapping away.
  const [bannerClosing, setBannerClosing] = useState(null);
  // ── offline indicator ────────────────────────────────────────────────────
  // Local-first architecture already means the app keeps working fully with
  // no connection — this is purely informational, so someone doesn't mistake
  // "no signal" for something being broken. window.onLine can be wrong at
  // the very first render in some browsers (defaults true before the network
  // stack's actually checked in), but the online/offline events themselves
  // are reliable from here on, so it self-corrects within a moment either way.
  const [isOffline, setIsOffline] = useState(typeof navigator!=='undefined' ? !navigator.onLine : false);
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); };
  }, []);
  // Mirrors the exact banner-collapsing pattern the backup/FY banners below
  // use — kept mounted for one more beat after going back online so that
  // exit plays instead of the banner (and everything below it) just
  // snapping away the instant connectivity returns.
  const offlineMounted = useMountTransition(isOffline, 340);
  const [fySummaryYear, setFySummaryYear] = useState(null); // calendar FY-start-year of the archived year being viewed, or null
  const [statement, setStatement] = useState(null); // Export › PDF pay statement: { months, yearLabel, rangeLabel }
  const [fySummaryPrintMode, setFySummaryPrintMode] = useState(false); // true when opened via Financial Year export (all periods expanded, Print button shown)
  const [archiveExpandedPeriod, setArchiveExpandedPeriod] = useState(null); // short label of the expanded period within that year, or null
  const [taxImpactExpanded, setTaxImpactExpanded] = useState(false);
  const [dataManagementExpanded, setDataManagementExpanded] = useState(false);
  // Starts open on desktop (there's room), collapsed on mobile — matches
  // the same isWide-only default the redesigned Home tile row assumes.
  const [salaryBreakdownExpanded, setSalaryBreakdownExpanded] = useState(true);
  // Navigating away from Home resets this back to its starting state —
  // collapsed on mobile, open on desktop — so returning to Home later
  // doesn't leave something open from a previous visit that's easy to
  // forget was expanded (mobile), while desktop keeps its always-open default.
  useEffect(()=>{ if (tab!=='dashboard') setSalaryBreakdownExpanded(isWide); },[tab]);
  // Desktop never shows a tap-to-expand affordance on this card at all
  // (it's meant to just always be open there) — so if it was collapsed
  // while narrow and the window is then widened past the breakpoint
  // without changing tabs, there'd be nothing left to tap it back open
  // with. Re-opening it the moment isWide flips true closes that gap;
  // narrowing back doesn't need the same treatment since mobile's own
  // tap-to-expand header is always available regardless of prior state.
  useEffect(()=>{ if (isWide) setSalaryBreakdownExpanded(true); },[isWide]);
  // Mobile-only: the Calendar View colour key is collapsed by default,
  // since it otherwise eats a big chunk of the screen right after the
  // grid on first load. Desktop still shows it inline unconditionally.
  const [calLegendExpanded, setCalLegendExpanded] = useState(false);
  const [taxCalcActualDetailOpen, setTaxCalcActualDetailOpen] = useState(false);
  const [taxCalcForecastDetailOpen, setTaxCalcForecastDetailOpen] = useState(false);
  const [configExpanded, setConfigExpanded] = useState(false);
  const [exportDataExpanded, setExportDataExpanded] = useState(false);

  // Configuration must stay visibly open for as long as rank/pay point
  // setup is incomplete — that's the critical first-run flow, not
  // something a collapse toggle should be able to hide. The moment setup
  // actually completes, it's left open rather than snapping shut, since
  // the person was just looking at it.
  const configSetupIncomplete = !settings.rank || !settings.service;
  // Adjusted during render, not in a useEffect — an effect-based version
  // of this ran one full commit behind: the very render where
  // configSetupIncomplete first flips to false (the instant Pay Point
  // gets a value) already computes configShown from the OLD configExpanded
  // (still false, since the effect that would flip it hasn't run yet), so
  // THAT render genuinely paints the section closed — tearing down and
  // recreating every DOM node inside it, including whichever <select> the
  // person had just used to finish setup, mid-interaction. This is the
  // "adjust state while rendering" pattern React itself documents for
  // exactly this shape of problem: comparing against state from the
  // previous render, and correcting before anything commits, rather than
  // after. React re-runs the render synchronously when a setState call
  // during render actually changes a value, so the corrected result is
  // what reaches the DOM — never the momentarily-wrong one.
  // Deliberately its OWN flag, not folded into configExpanded: on desktop,
  // configExpanded is also what pops this card out into a modal overlay
  // (showModal in TabSettings.jsx). Setting configExpanded=true here to
  // keep the card open the moment setup completes was ALSO, unintentionally,
  // a "pop into a modal" request — so on desktop specifically, finishing
  // setup immediately swapped the inline card out for a modal popover the
  // person never asked for, which is its own genuine "the whole thing just
  // closed and reopened somewhere else" bug, distinct from (and on top of)
  // the render-timing one above. justCompletedSetup keeps this card open
  // AND inline, exactly like configSetupIncomplete already does, without
  // touching configExpanded at all — the desktop modal stays something
  // only an explicit ask ever triggers: a click on the header once setup's
  // done (see its onClick in TabSettings.jsx, which clears this flag once
  // the person makes that choice themselves).
  const [prevConfigSetupIncomplete, setPrevConfigSetupIncomplete] = useState(configSetupIncomplete);
  const [justCompletedSetup, setJustCompletedSetup] = useState(false);
  if (configSetupIncomplete !== prevConfigSetupIncomplete) {
    setPrevConfigSetupIncomplete(configSetupIncomplete);
    if (prevConfigSetupIncomplete && !configSetupIncomplete) setJustCompletedSetup(true);
  }
  const configShown = configExpanded || configSetupIncomplete || justCompletedSetup;
  // First-time setup: once the pay point is picked on the setup card, ask
  // about monthly deductions. Yes opens the Monthly deductions card in
  // More..; No (or later) goes to Home.
  const [askDeductions, setAskDeductions] = useState(false);
  const [openDedRequest, setOpenDedRequest] = useState(false);
  // Until setup is finished (rank, pay point, then the deductions step),
  // the rest of the app is hidden: no nav, only the setup card on Home.
  const setupGated = !isSetUp(settings) || askDeductions;
  const gateStyle = setupGated ? 'full' : null;
  useEffect(()=>{ if (setupGated && tab!=='dashboard') setTab('dashboard'); }, [setupGated, tab]);
  const setupFlow = { gate: gateStyle, ask: askDeductions, done: () => setAskDeductions(true),
    answer: yes => { setAskDeductions(false); if (yes) { setOpenDedRequest(true); setTab('settings'); } else setTab('dashboard'); } };
  // Leaving More.. right after finishing setup ends the keep-it-open
  // grace too, so the card is back to its normal collapsed state next visit.
  // Tracked during render (like prevConfigSetupIncomplete above) rather than
  // in an effect cleanup, which StrictMode's double-invoke would fire early.
  const [prevTabForSetup, setPrevTabForSetup] = useState(tab);
  if (tab !== prevTabForSetup) {
    setPrevTabForSetup(tab);
    if (prevTabForSetup === 'settings' && justCompletedSetup) setJustCompletedSetup(false);
  }
  // Picking the first pay point finishes setup: leave the card up for a
  // moment so the choice visibly lands (the Saved tick, the rates), then
  // close the popup and collapse the card underneath it, rather than
  // leaving it open until it's clicked shut.
  useEffect(() => {
    if (!justCompletedSetup) return;
    const t = setTimeout(() => { setJustCompletedSetup(false); setConfigExpanded(false); }, 1000);
    return () => clearTimeout(t);
  }, [justCompletedSetup]);
  const [financialYearsExpanded, setFinancialYearsExpanded] = useState(false);
  const [pulseBackupBtn, setPulseBackupBtn] = useState(false);

  const mainRef   = useRef(null);
  // Portal target for the More.. tab's desktop popup cards — rendering
  // into this node (a sibling of <main>, not a descendant) means the
  // popups escape <main>'s own overflowY:auto scroll container entirely,
  // so they're never clipped or dragged around by its internal scroll.
  const contentWrapRef = useRef(null);
  const fileRef   = useRef(null);
  const monthRefs = useRef({});
  // ── bottom mobile nav's sliding pill — measured against the real
  // button layout (fluid via clamp(), see the nav CSS) rather than
  // assumed to be 1/6th width, so it stays correct at any phone size.
  // A state-backed callback ref (not a plain useRef) so mounting the nav
  // itself — which happens after the auth/loading gate resolves, well
  // after this component's first render — reliably re-triggers the
  // placement effect below rather than firing once too early and never
  // again.
  const [navEl, setNavEl] = useState(null);
  const navBtnRefs = useRef({});
  const [navPillRect, setNavPillRect] = useState({ left: 0, width: 0 });
  const navPillRef = useRef(navPillRect);
  const navPillCancelRef = useRef([() => {}, () => {}]);
  const stickyRef = useRef(null);
  const entryRefs = useRef({});
  const carmsToggleRef = useRef(null);
  const periodGroupRefs = useRef({});
  const calSwipeStartX = useRef(null);

  // Desktop-only custom date picker for the CARMS submission-date fields —
  // native <input type="date"> stays exactly as-is on mobile, where it
  // already works well. datePickerFor is null (closed) or 'ot'/'pa'
  // (which field it's editing); datePickerMonth is the YYYY-MM currently
  // shown, independent of the selected value so browsing doesn't move it.
  const [datePickerFor, setDatePickerFor] = useState(null);
  // Any other screen can borrow the same calendar pop-up: it hands over the
  // current value, what to do with the pick and the line shown above the grid.
  const customPickerRef = useRef(null);
  const openCustomDatePicker = (value, onSelect, title) => { customPickerRef.current = { value, onSelect, title }; setDatePickerMonth((value||todayStr).slice(0,7)); setDatePickerFor('custom'); };
  const [datePickerMonth, setDatePickerMonth] = useState(todayStr.slice(0,7));
  // One shift's claim being marked submitted straight from Summary (a day
  // card's "To submit" box, or a not-submitted label): {id, ot, pa}.
  const [quickSubmit, setQuickSubmit] = useState(null);
  // Bulk 'mark as submitted' with a date long after the oldest shift picked:
  // asks first, since every claim then lands on that date's payday.
  const [bulkSubmitCheck, setBulkSubmitCheck] = useState(null);

  // ── Escape closes whatever's open ───────────────────────────────────────
  // Every dismissible overlay in the app could so far only be closed by
  // clicking its backdrop or an explicit button — a standard desktop
  // affordance (and this app genuinely has a desktop layout, not just
  // mobile) that had only ever been built for the time wheel picker.
  // Mirrors each overlay's own backdrop-click behaviour exactly, including
  // the Settings popovers closing all five expand flags at once.
  useEscapeToClose(signOutConfirmOpen, () => setSignOutConfirmOpen(false));
  // Sends anything still waiting. Called after the first sync, when the
  // device comes back online and when the app returns to the front, so an
  // edit whose push failed doesn't sit unsent until the next edit.
  const pushAllPending = () => Promise.all([
    pushRowChanges('entries', entriesRef.current, lastSyncedEntriesRef, persistLastSyncedEntries),
    pushRowChanges('toil_taken', toilTakenRef.current, lastSyncedToilRef, persistLastSyncedToil),
    settingsRef.current ? pushSettingsChange(settingsRef.current) : 0,
  ]).catch(()=>{}).finally(refreshUnsynced);
  const pushAllPendingRef = useRef(pushAllPending);
  pushAllPendingRef.current = pushAllPending;
  useEffect(()=>{
    const go = () => { if (document.visibilityState === 'visible') pushAllPendingRef.current(); };
    window.addEventListener('online', go);
    document.addEventListener('visibilitychange', go);
    return ()=>{ window.removeEventListener('online', go); document.removeEventListener('visibilitychange', go); };
  },[]);
  // Opening Sign out tries to send anything still waiting, so the box can
  // say plainly whether signing out would lose anything.
  useEffect(()=>{
    if (!signOutConfirmOpen) return;
    pushAllPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[signOutConfirmOpen]);
  useEscapeToClose(restoreConfirmOpen, () => setRestoreConfirmOpen(false));
  useEscapeToClose(payslipModalOpen, () => setPayslipModalOpen(false));
  useEscapeToClose(confirmCreateDay, () => setConfirmCreateDay(null));
  useEscapeToClose(selectedCalDay && !datePickerFor, () => { setSelectedCalDay(null); setConfirmDel(null); });
  useEscapeToClose(datePickerFor, () => setDatePickerFor(null));
  useEscapeToClose(!!discardAsk, () => setDiscardAsk(null));
  // Full-screen views that open over everything else: Escape and back close
  // just that view, not the More.. pop-up it was opened from.
  const closeFySummary = useCallback(() => { setFySummaryYear(null); setFySummaryPrintMode(false); }, []);
  const closePayslipPreview = useCallback(() => setPayslipPreview(null), []);
  useEscapeToClose(fySummaryYear!=null, closeFySummary, { top:true });
  useBackButtonCloses(fySummaryYear!=null, closeFySummary, { top:true });
  useEscapeToClose(!!payslipPreview, closePayslipPreview, { top:true });
  useBackButtonCloses(!!payslipPreview, closePayslipPreview, { top:true });
  // The date picker opened from the calendar day card: back closes the picker only.
  const closeDatePicker = useCallback(() => setDatePickerFor(null), []);
  useBackButtonCloses(!!(datePickerFor && selectedCalDay), closeDatePicker, { top:true });
  useEscapeToClose(
    configExpanded || taxImpactExpanded || financialYearsExpanded || exportDataExpanded || dataManagementExpanded,
    () => { setConfigExpanded(false); setTaxImpactExpanded(false); setFinancialYearsExpanded(false); setExportDataExpanded(false); setDataManagementExpanded(false); }
  );
  // ── Android back closes whatever's open ─────────────────────────────────
  // Same overlay list as the Escape handling above, collapsed into one
  // combined "is anything open" check and one "close everything" — only one
  // of these is ever realistically open at a time, so there's no need to
  // track which specific one for this. See useBackButtonCloses for why this
  // needs pushState/popstate rather than something simpler.
  useBackButtonCloses(
    !!(signOutConfirmOpen || restoreConfirmOpen || payslipModalOpen || confirmCreateDay || selectedCalDay || datePickerFor || discardAsk
      || configExpanded || taxImpactExpanded || financialYearsExpanded || exportDataExpanded || dataManagementExpanded),
    () => {
      setSignOutConfirmOpen(false); setRestoreConfirmOpen(false); setPayslipModalOpen(false);
      setChartTap(null);
      setConfirmCreateDay(null);
      setSelectedCalDay(null); setConfirmDel(null);
      setDatePickerFor(null);
      setDiscardAsk(null);
      setConfigExpanded(false); setTaxImpactExpanded(false); setFinancialYearsExpanded(false); setExportDataExpanded(false); setDataManagementExpanded(false);
    }
  );
  // ── mirrored close for the same seven overlays ──────────────────────────
  // Each one currently pops in with .alert-pop/.sheet-pop but hard-unmounts
  // the instant it closes — no reverse animation ever plays. Keeps each
  // overlay mounted for one more beat after it closes so its JSX below can
  // swap in the matching "-out" class instead of just vanishing. 220ms here
  // matches the CSS exit animations' own duration (see alertPopOut/
  // sheetPopOut below); Settings' modal-pop/accordion-in popovers are
  // deliberately left out of this — they already made the opposite call on
  // purpose (see TabSettings.jsx / the accordion-in comment in the
  // stylesheet below) and that reasoning still holds.
  const signOutMounted = useMountTransition(signOutConfirmOpen, 220);
  const restoreMounted = useMountTransition(restoreConfirmOpen, 220);
  const payslipMounted = useMountTransition(payslipModalOpen, 220);
  const confirmCreateDayMounted = useMountTransition(!!confirmCreateDay, 220);
  const selectedCalDayMounted = useMountTransition(!!selectedCalDay, 220);
  const datePickerMounted = useMountTransition(!!datePickerFor, 220);
  const discardMounted = useMountTransition(!!discardAsk, 220);
  // ── drag-to-dismiss for the mobile bottom sheets ─────────────────────────
  // Desktop's alert-pop dialogs are centred, not edge-anchored, and never
  // render a grabber — this only ever engages via the mobile sheet-pop
  // markup below. The CARMS/PA multi-select bar (TabCarms.jsx) reuses the
  // sheet-pop class purely for its pop-in/out timing but is a small
  // rounded-all-corners toolbar with no backdrop, not an edge-to-edge sheet,
  // so it's deliberately not wired up here.
  // ── focus management for every overlay above ─────────────────────────────
  // Moves focus into each dialog the instant it opens, traps Tab/Shift+Tab
  // among its own controls while open, and restores focus to whatever
  // opened it on close — see useFocusTrap.js. Deliberately keyed to the
  // real open state (signOutConfirmOpen etc.), not the *Mounted flags above
  // — trapping Tab inside a dialog that's already mid-close-animation and
  // invisible would be wrong. Each ref goes on the dialog's actual content
  // box in the JSX below, never its backdrop.
  const signOutTrapRef = useRef(null); useFocusTrap(signOutConfirmOpen, signOutTrapRef);
  const restoreTrapRef = useRef(null); useFocusTrap(restoreConfirmOpen, restoreTrapRef);
  const payslipTrapRef = useRef(null); useFocusTrap(payslipModalOpen, payslipTrapRef);
  const confirmCreateDayTrapRef = useRef(null); useFocusTrap(!!confirmCreateDay, confirmCreateDayTrapRef);
  const selectedCalDayTrapRef = useRef(null); useFocusTrap(!!selectedCalDay, selectedCalDayTrapRef);
  const datePickerTrapRef = useRef(null); useFocusTrap(!!datePickerFor, datePickerTrapRef);
  const discardTrapRef = useRef(null); useFocusTrap(!!discardAsk, discardTrapRef);
  const discardAskV = useLastTruthy(discardAsk);
  const pendingRestoreV = useLastTruthy(pendingRestore);
  // These four close to null/'' rather than false, and their JSX below reads
  // the value itself to decide what to render — holding the last real value
  // keeps that content stable during the mounted-but-closing tail above.
  const confirmCreateDayV = useLastTruthy(confirmCreateDay);
  const selectedCalDayV = useLastTruthy(selectedCalDay);
  const datePickerForV = useLastTruthy(datePickerFor);
  const quickSubmitV = useLastTruthy(quickSubmit);
  const notesRef = useRef(null);
  // What's already been pushed to Supabase, keyed by row id — compared
  // against on every local change so only genuinely new/edited/removed
  // items get pushed, not the whole array on every render. Hydrated from
  // localStorage on mount, and re-persisted on every mutation below —
  // without this, a plain page reload would forget everything this device
  // has ever actually synced, since useRef alone doesn't survive that.
  const syncGenRef = useRef(0); // bumped when local account data is cleared; see pullAndMergeRows
  // "Synced" bookkeeping only counts for items this device actually holds.
  // If the two ever disagree on load (the app closed mid-sync, so the synced
  // list was saved but the items weren't), an item marked synced but missing
  // locally used to be read as "deleted here" and soft-deleted on the server
  // — wiping it from every device. It's dropped from the synced list instead,
  // so the next pull simply brings it back.
  const keepHeld = dropUnheldSynced;
  const lastSyncedEntriesRef = useRef(null);
  if (lastSyncedEntriesRef.current === null) lastSyncedEntriesRef.current = keepHeld(new Map(Object.entries(dualRead(KEYS.lastSyncedEntries,{}))), entries);
  const lastSyncedToilRef = useRef(null);
  if (lastSyncedToilRef.current === null) lastSyncedToilRef.current = keepHeld(new Map(Object.entries(dualRead(KEYS.lastSyncedToilTaken,{}))), toilTaken);
  // Every id this device has shown during this session. A deletion is only
  // ever pushed for one of these — a person can only delete what they've had
  // on screen — never for an id this device never held.
  const seenIdsRef = useRef(null);
  if (seenIdsRef.current === null) seenIdsRef.current = { entries: new Set(entries.map(e=>e.id)), toil_taken: new Set(toilTaken.map(t=>t.id)) };
  useEffect(()=>{ entries.forEach(e=>seenIdsRef.current.entries.add(e.id)); },[entries]);
  useEffect(()=>{ toilTaken.forEach(t=>seenIdsRef.current.toil_taken.add(t.id)); },[toilTaken]);
  // Ids made or changed on this device and not yet synced (see trackPending
  // in sync.js). The first run after this was added has no saved set, so it
  // starts from whatever here hasn't been synced yet, as before.
  const loadPending = (key, items, synced) => {
    const saved = dualRead(key, null);
    return new Set(Array.isArray(saved) ? saved : items.filter(it => !synced.has(it.id)).map(it => it.id));
  };
  const pendingRef = useRef(null);
  if (pendingRef.current === null) pendingRef.current = {
    entries: loadPending(KEYS.pendingEntries, entries, lastSyncedEntriesRef.current),
    toil_taken: loadPending(KEYS.pendingToilTaken, toilTaken, lastSyncedToilRef.current),
  };
  const prevJsonRef = useRef(null);
  if (prevJsonRef.current === null) prevJsonRef.current = {
    entries: new Map(entries.map(e => [e.id, JSON.stringify(e)])),
    toil_taken: new Map(toilTaken.map(t => [t.id, JSON.stringify(t)])),
  };
  const persistPending = (table) => dualWrite(table === 'entries' ? KEYS.pendingEntries : KEYS.pendingToilTaken, [...pendingRef.current[table]]);
  const resetPending = () => {
    pendingRef.current = { entries: new Set(), toil_taken: new Set() };
    prevJsonRef.current = { entries: new Map(), toil_taken: new Map() };
    persistPending('entries'); persistPending('toil_taken');
  };
  const lastSyncedSettingsRef = useRef(dualRead(KEYS.lastSyncedSettings,null));
  // Newest settings-row updated_at this device has actually established —
  // either by pushing it, or by accepting an incoming pull/realtime update.
  // hasNoPendingLocalEdit alone answers "does this match what I think is
  // synced", which a stale, late-arriving echo can satisfy purely by
  // coincidence once a newer push has already landed; comparing timestamps
  // catches that regardless. See isStaleSettingsUpdate in sync.js.
  const lastSettingsUpdatedAtRef = useRef(dualRead(KEYS.lastSettingsUpdatedAt,null));
  const persistLastSyncedEntries = () => dualWrite(KEYS.lastSyncedEntries, Object.fromEntries(lastSyncedEntriesRef.current));
  const persistLastSyncedToil = () => dualWrite(KEYS.lastSyncedToilTaken, Object.fromEntries(lastSyncedToilRef.current));
  const persistLastSyncedSettings = () => dualWrite(KEYS.lastSyncedSettings, lastSyncedSettingsRef.current);
  const persistLastSettingsUpdatedAt = () => dualWrite(KEYS.lastSettingsUpdatedAt, lastSettingsUpdatedAtRef.current);
  // Always-current mirrors of local state, for the async pull/realtime code
  // below — a value captured at the top of a useEffect can be stale by the
  // time an awaited call or an event callback actually runs.
  const entriesRef = useRef(entries);
  const toilTakenRef = useRef(toilTaken);
  const settingsRef = useRef(settings);
  useEffect(()=>{ entriesRef.current = entries; },[entries]);
  useEffect(()=>{ toilTakenRef.current = toilTaken; },[toilTaken]);
  useEffect(()=>{ settingsRef.current = settings; },[settings]);
  // Guards pushRowChanges/pushSettingsChange against firing before the
  // post-unlock catch-up pull has actually finished. Without this, an edit
  // made in the narrow window between dataKey becoming ready and that pull
  // completing hits push while lastSyncedRef is still empty — every local
  // row (not just the edit) then reads as "unsynced" and gets upserted,
  // potentially overwriting correct server data with this device's stale
  // copies. An edit made during the blocked window isn't lost: it's already
  // in local state/localStorage, and the pull's own merge logic keeps a
  // genuinely-new local row, so it rides along and pushes correctly once
  // this flips true.
  const initialSyncDoneRef = useRef(false);
  // Per-table promise chain so overlapping pushRowChanges calls for the
  // same table (a delete followed by a fast Undo, or any two rapid edits)
  // are serialized rather than left to race — see pushRowChanges' own
  // comment for the concrete failure this prevents.
  const pushChainRef = useRef({});
  // Carves out the one exception to onAuthStateChange's otherwise-correct
  // "any time a session ends, for any reason, clear local data" rule (see
  // that rule's own comment for why it's right everywhere else). Account
  // deletion is the one case it isn't: the edge function cascades the
  // user's cloud rows away via the schema's own foreign keys, so by the
  // time the token this session was using stops resolving to a real user
  // (the very next auto-refresh, same mechanism as an ordinary expired
  // session) there is no server copy left for "the real data is safe on
  // Supabase" to refer to — and the Delete Account screen explicitly
  // promises local data survives. Set for exactly one onAuthStateChange
  // firing, then consumed, so every other reason a session ends still
  // clears local data precisely as intended.
  const justDeletedAccountRef = useRef(false);

  const blankForm = { date:todayStr, reason:'', hours133:'', hours150:'', hours200:'', paRate:'None', comments:'', recordShiftTimes:true, rosteredStart:'', rosteredEnd:'', actualStart:'', actualEnd:'', dutyType:'normal', otRateTier:'hours133', otAuto:true, takeAs:'pay', toilHours:'', otSubmitted:false, paSubmitted:false, otSubmittedDate:'', paSubmittedDate:'' };
  const [form, setForm] = useState(blankForm);

  // ── cloud push sync ──────────────────────────────────────────────────────
  // Local state (via dualWrite, below) stays the instant, source-of-truth
  // write — this only ever runs after that, in the background, and never
  // blocks or slows down anything the person sees. Diffs against what was
  // last pushed so an edit to one entry doesn't reupload every other one.
  // Deliberately no retry queue or offline detection yet — a failed push
  // here is silently dropped rather than lost data, since local storage
  // already has the real copy; that gap is closed by pull-and-merge on
  // sign-in, which is the next piece, not this one.
  function refreshUnsynced() {
    if (!session || !dataKey || !initialSyncDoneRef.current) { setUnsynced(u => u.length ? [] : u); return; }
    const e = computeRowPushDiff(entriesRef.current, lastSyncedEntriesRef.current, pendingRef.current.entries);
    const t = computeRowPushDiff(toilTakenRef.current, lastSyncedToilRef.current, pendingRef.current.toil_taken);
    const dels = e.toDelete.length + t.toDelete.length;
    const list = [
      ...[...e.toUpsert].sort((a,b)=>a.date<b.date?-1:1).map(x => ({ key:'e'+x.id, text: longDay(x.date) + (x.reason ? ' · ' + x.reason : '') })),
      ...t.toUpsert.map(x => ({ key:'t'+x.id, text: 'TOIL taken · ' + longDay(x.date) })),
      ...(dels ? [{ key:'del', text: dels === 1 ? '1 deleted item' : dels + ' deleted items' }] : []),
      ...(settingsUnsynced(settingsRef.current, lastSyncedSettingsRef.current) ? [{ key:'set', text:'Rank, pay point and settings' }] : []),
    ];
    setUnsynced(u => (u.length === list.length && u.every((x,i)=>x.key===list[i].key && x.text===list[i].text)) ? u : list);
  }

  // Wipe All Data on another device. Every device checks the account's wipe
  // time before it syncs; one still holding data from before the wipe clears
  // its copy here, rather than uploading it again as if it were new.
  const wipeCheckRef = useRef({ at: 0, p: null });
  function checkWipe() {
    if (!supabase || !session) return Promise.resolve(false);
    const c = wipeCheckRef.current;
    if (c.p && Date.now() - c.at < 3000) return c.p;
    const uid = session.user.id;
    const p = (async () => {
      const { data, error } = await supabase.from('user_keys').select('data_wiped_at').eq('user_id', uid).maybeSingle();
      if (error) return false; // can't tell: carry on as before
      const hasLocal = (entriesRef.current?.length || 0) + (toilTakenRef.current?.length || 0) > 0;
      const r = wipeAction(data?.data_wiped_at ?? null, dualRead(KEYS.wipeSeen, null), dualRead(KEYS.lastSyncedAt, null), hasLocal);
      if (r.clear) {
        clearForWipe();
        addToast('Your data was wiped on another device, so this one has been cleared to match.', 'warn', null, 6000);
        // Then fetch whatever is in the cloud now (data added since the wipe).
        setTimeout(() => {
          pullAndMergeRows('entries', entriesRef, setEntries, lastSyncedEntriesRef, persistLastSyncedEntries, true).catch(()=>{});
          pullAndMergeRows('toil_taken', toilTakenRef, setToilTaken, lastSyncedToilRef, persistLastSyncedToil, true).catch(()=>{});
          pullAndMergeSettings().catch(()=>{});
        }, 0);
      }
      dualWrite(KEYS.wipeSeen, r.seen);
      return r.clear;
    })().catch(() => false);
    wipeCheckRef.current = { at: Date.now(), p };
    return p;
  }
  function clearForWipe() {
    syncGenRef.current++;
    entriesRef.current = []; toilTakenRef.current = [];
    setEntries([]); setToilTaken([]);
    // Settings go blank too (keeping this device's theme), so the next push
    // takes the cloud's settings instead of sending old ones back up.
    const cur = settingsRef.current || {};
    saveSett({ rank:'', service:'', ...(cur.theme !== undefined ? { theme: cur.theme, themeAt: cur.themeAt } : {}) });
    lastSyncedEntriesRef.current = new Map(); persistLastSyncedEntries();
    lastSyncedToilRef.current = new Map(); persistLastSyncedToil();
    lastSyncedSettingsRef.current = null; persistLastSyncedSettings();
    lastSettingsUpdatedAtRef.current = null; persistLastSettingsUpdatedAt();
    dualWrite(KEYS.entries, []); dualWrite(KEYS.toilTaken, []);
    dualWrite(KEYS.pullStateEntries, null); dualWrite(KEYS.pullStateToilTaken, null);
    resetPending();
  }

  async function pushRowChanges(table, items, lastSyncedRef, persistFn) {
    if (!supabase || !session || !dataKey || !initialSyncDoneRef.current) return;
    // Serialized per table via pushChainRef, rather than left free to race:
    // without this, a delete followed by a fast Undo (a real window on a
    // slow connection, not just two clicks) could compute their diffs
    // concurrently against a lastSyncedRef the other call was still
    // mid-mutating. Concretely: Undo's push would see the row as "already
    // in sync" because the delete's own network call hadn't resolved and
    // cleared lastSyncedRef yet, and then the delete's success handler
    // would clear it anyway once it did land — leaving the server
    // soft-deleted while the row sat restored on screen, with nothing left
    // to notice the mismatch until some unrelated later edit. Chaining
    // each call after the previous one for the same table means a later
    // call's diff always runs against a lastSyncedRef that already
    // reflects everything earlier calls did — Undo's push, run only once
    // the delete's own push has fully settled, correctly sees the id is no
    // longer marked synced and re-upserts it with deleted_at cleared.
    const run = async () => {
      const uid = session.user.id;
      // computeRowPushDiff has no way to tell "genuinely new, never
      // synced" apart from "the initial pull just hasn't reconciled this
      // id yet" — an empty lastSyncedRef makes every local item look
      // unsynced either way. That distinction can only be made by NOT
      // calling this function until the initial pull has finished, which
      // is exactly what initialSyncDoneRef above guards.
      // The latest items, not the snapshot taken when this was queued: a row
      // that arrived from another device while this waited its turn would
      // otherwise look locally deleted and be soft-deleted on the server.
      const live = table === 'entries' ? entriesRef.current : table === 'toil_taken' ? toilTakenRef.current : items;
      const pending = pendingRef.current[table];
      const diff = computeRowPushDiff(live || items, lastSyncedRef.current, pending);
      // Anything going up is checked against a wipe on another device first.
      if (diff.toUpsert.length && await checkWipe()) return 0;
      const { toUpsert } = diff;
      const seen = seenIdsRef.current[table] || new Set();
      const toDelete = diff.toDelete.filter(id => seen.has(id));
      const neverHeld = diff.toDelete.filter(id => !seen.has(id));
      if (neverHeld.length) {
        neverHeld.forEach(id => lastSyncedRef.current.delete(id)); persistFn();
        console.warn(`[sync] ${table}: not deleting ${neverHeld.length} item(s) this device never held; they'll be pulled back down`);
      }
      if (toUpsert.length === 0 && toDelete.length === 0) return 0;
      const now = new Date().toISOString();
      let failed = 0;
      const gone = [];
      for (const item of toUpsert) {
        try {
          const ciphertext = await encryptWithDataKey(dataKey, item);
          // An edit to a row this device has synced before goes up as an
          // update, never an insert. If the row isn't on the server any more,
          // another device removed it outright (Wipe All Data), and an upsert
          // would bring this device's stale copy back as if it were new. So
          // it's dropped here instead. Rows older than the cloud retention
          // window are pruned from the server on purpose and keep the upsert.
          if (pushModeFor(item, lastSyncedRef.current, isWithinCloudRetention) === 'update') {
            const { data, error } = await supabase.from(table).update({ ciphertext, updated_at: now, deleted_at: null }).eq('id', item.id).eq('user_id', uid).select('id');
            if (error) { failed++; console.error(`[sync] push failed for ${table} id=${item.id}:`, error.message || error); continue; }
            if (!data || !data.length) { gone.push(item.id); lastSyncedRef.current.delete(item.id); persistFn(); continue; }
            lastSyncedRef.current.set(item.id, JSON.stringify(item)); persistFn(); markSynced();
            pending.delete(item.id); persistPending(table);
            continue;
          }
          const { error } = await supabase.from(table).upsert({ id: item.id, user_id: uid, ciphertext, updated_at: now, deleted_at: null });
          if (!error) { lastSyncedRef.current.set(item.id, JSON.stringify(item)); persistFn(); markSynced(); pending.delete(item.id); persistPending(table); }
          else { failed++; console.error(`[sync] push failed for ${table} id=${item.id}:`, error.message || error); }
        } catch (e) { failed++; console.error(`[sync] push threw for ${table} id=${item.id}:`, e.message || e); }
      }
      if (gone.length) {
        console.warn(`[sync] ${table}: ${gone.length} item(s) were removed on another device; dropping them here`);
        const drop = new Set(gone);
        (table === 'entries' ? setEntries : setToilTaken)(prev => prev.filter(it => !drop.has(it.id)));
        // The rest of this device's copy is likely stale too: a full pull
        // clears out everything else that went in the same wipe.
        setTimeout(() => {
          const p = table === 'entries'
            ? pullAndMergeRows('entries', entriesRef, setEntries, lastSyncedEntriesRef, persistLastSyncedEntries, true)
            : pullAndMergeRows('toil_taken', toilTakenRef, setToilTaken, lastSyncedToilRef, persistLastSyncedToil, true);
          p.catch(() => {});
        }, 0);
      }
      for (const id of toDelete) {
        try {
          const { error } = await supabase.from(table).update({ deleted_at: now, updated_at: now }).eq('id', id).eq('user_id', uid);
          if (!error) {
            lastSyncedRef.current.delete(id); persistFn(); markSynced();
            // Undone while the removal was on its way: the row is back here
            // and now unsynced, so it counts as this device's to send up.
            const nowItems = table === 'entries' ? entriesRef.current : toilTakenRef.current;
            if (nowItems.some(it => it.id === id)) { pending.add(id); persistPending(table); }
          }
          else { failed++; console.error(`[sync] soft-delete failed for ${table} id=${id}:`, error.message || error); }
        } catch (e) { failed++; console.error(`[sync] soft-delete threw for ${table} id=${id}:`, e.message || e); }
      }
      refreshUnsynced();
      return failed;
    };
    return chainSequential(pushChainRef.current, table, run);
  }

  async function pushSettingsChange(settingsObj) {
    if (!supabase || !session || !dataKey || !initialSyncDoneRef.current) return;
    // Serialized via pushChainRef, same fix and same reason as
    // pushRowChanges above — this used to be the one push path left free
    // to race. Two edits in quick succession (e.g. picking Rank, then
    // immediately Pay Point, before the first upsert has even resolved)
    // fired two overlapping, unserialized upserts for the same settings
    // row. Whichever happened to resolve LAST won the actual write and
    // set lastSyncedSettingsRef last, regardless of call order — so the
    // earlier (rank-only) push could complete after the later (rank+
    // service) one, silently overwriting it server-side. That stale
    // write then echoed back over realtime; since lastSyncedSettingsRef
    // now matched what had just landed, hasNoPendingLocalEdit had nothing
    // left to compare against and let the echo through, visibly reverting
    // the just-picked Pay Point back to empty — reported as "picking Rank
    // keeps jumping back and closing Pay Point," with a genuine repeat
    // "Saved" flash each time it happened. Chaining each call after the
    // previous one for this same key means a later edit's push always
    // starts from a lastSyncedSettingsRef that already reflects the
    // earlier one, so pushes land in the order they were made, not
    // whichever the network happened to finish first.
    const run = async () => {
      let json = JSON.stringify(settingsObj);
      if (lastSyncedSettingsRef.current === json || hasNoPendingLocalEdit(settingsObj, lastSyncedSettingsRef.current ?? undefined) && lastSyncedSettingsRef.current != null) return 0;
      if (await checkWipe()) return 0;
      try {
        // Blank rank/pay point here must never replace real ones in the
        // cloud (a device signed in moments ago, with a theme picked before
        // its first pull finished, wiped someone's settings this way). Take
        // the cloud's settings instead, keeping this device's theme choice.
        if (!settingsObj.rank) {
          const { data: cur } = await supabase.from('settings').select('ciphertext, updated_at').eq('user_id', session.user.id).maybeSingle();
          if (cur) {
            const remote = await decryptWithDataKey(dataKey, cur.ciphertext).catch(()=>null);
            if (remote && remote.rank) {
              const merged = newestTheme(migrateSettings(remote), settingsObj);
              lastSyncedSettingsRef.current = JSON.stringify(remote); persistLastSyncedSettings();
              lastSettingsUpdatedAtRef.current = cur.updated_at; persistLastSettingsUpdatedAt();
              setSettings(merged);
              return 0;
            }
          }
        }
        // If another device changed settings since this one last synced, merge
        // field by field rather than sending this whole copy over theirs (and
        // never send an older theme over a newer pick made elsewhere).
        else {
          const { data: cur } = await supabase.from('settings').select('ciphertext').eq('user_id', session.user.id).maybeSingle();
          const remote = cur ? await decryptWithDataKey(dataKey, cur.ciphertext).catch(()=>null) : null;
          let base = null; try { base = lastSyncedSettingsRef.current ? JSON.parse(lastSyncedSettingsRef.current) : null; } catch { base = null; }
          const fixed = remote ? mergeSettings3(base, settingsObj, migrateSettings(remote)) : settingsObj;
          if (remote && remoteSettingsChanged(fixed, settingsObj)) { settingsObj = fixed; json = JSON.stringify(fixed); setSettings(fixed); }
        }
        const ciphertext = await encryptWithDataKey(dataKey, settingsObj);
        const now = new Date().toISOString();
        // The server stamps updated_at with its own clock (migration 08) and
        // that value is kept, so devices whose clocks disagree still agree
        // on which settings copy is newer.
        const { data: saved, error } = await supabase.from('settings').upsert({ user_id: session.user.id, ciphertext, updated_at: now }).select('updated_at').maybeSingle();
        if (!error) {
          lastSyncedSettingsRef.current = json; persistLastSyncedSettings();
          lastSettingsUpdatedAtRef.current = saved?.updated_at || now; persistLastSettingsUpdatedAt();
          markSynced();
          refreshUnsynced();
          return 0;
        }
        console.error('[sync] push failed for settings:', error.message || error);
      } catch (e) { console.error('[sync] push threw for settings:', e.message || e); }
      refreshUnsynced();
      return 1;
    };
    return chainSequential(pushChainRef.current, 'settings', run);
  }

  // ── cloud pull + merge ──────────────────────────────────────────────────
  // Runs once when the data key first becomes ready (a fresh sign-in or a
  // freshly-unlocked device), and again every time the realtime channel
  // (re)connects, to close whatever gap opened while disconnected.
  //
  // The merge rule reuses lastSyncedRef rather than needing a separate
  // per-item local timestamp: if a local item's JSON still matches what
  // this device last believes it pushed, there's no unsynced local edit,
  // so it's safe to take whatever the server has (which may be newer, from
  // another device). If the local JSON has since diverged, there's a
  // pending local edit — keep it, and the next push cycle will send it up.
  // An item that WAS synced before but is missing from the server now
  // means another device deleted it — dropped locally too, not resurrected.
  //
  // Most pulls only ask for rows changed since this device's cursor (the
  // newest server updated_at it has seen), so opening the app downloads
  // what's new rather than every entry in the account. A full pull still
  // runs the first time, and weekly after that — see needsFullPull.
  async function pullAndMergeRows(table, itemsRef, setLocalItems, lastSyncedRef, persistFn, forceFull=false) {
    if (!supabase || !session || !dataKey) return;
    // If the account's local data is cleared (sign-out, session ended)
    // while this pull is still in flight, it must not write anything back
    // afterwards: a pull cursor restored over the cleared state made the
    // next sign-in fetch only recent changes, so the account looked empty
    // on that device. clearLocalAccountData bumps this generation.
    const gen = syncGenRef.current;
    const stale = () => gen !== syncGenRef.current;
    const uid = session.user.id;
    const stateKey = table === 'entries' ? KEYS.pullStateEntries : KEYS.pullStateToilTaken;
    const state = dualRead(stateKey, null);
    const today = localDateStr();
    const full = forceFull || needsFullPull(state, today);
    // Paged, because the API returns at most 1,000 rows per request. A list
    // cut short there would read as everything past row 1,000 having been
    // deleted elsewhere.
    const fetchAll = async (makeQuery) => {
      const out = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await makeQuery().order('id').range(from, from + 999);
        if (error) return { data: null, error };
        out.push(...data);
        if (data.length < 1000) return { data: out, error: null };
      }
    };
    const fail = (err) => { console.error(`[sync] pull failed for ${table}:`, err.message || err); throw new Error(err.message || 'pull failed'); };
    const [{ data: rows, error }, live] = await Promise.all([
      fetchAll(() => {
        const q = supabase.from(table).select('id, ciphertext, deleted_at, updated_at').eq('user_id', uid);
        return full ? q : q.gt('updated_at', pullSince(state.cursor));
      }),
      full ? null : supabase.from(table).select('id', { count: 'exact', head: true }).eq('user_id', uid).is('deleted_at', null),
    ]);
    if (error || live?.error) fail(error || live.error);
    if (!rows || stale()) return;
    if (!full) {
      const delta = [];
      for (const row of rows) {
        if (row.deleted_at) { delta.push({ id: row.id, deleted: true }); continue; }
        try { delta.push({ id: row.id, deleted: false, item: await decryptWithDataKey(dataKey, row.ciphertext) }); }
        catch (e) { /* unreadable: keep this device's copy, as the full pull does */ }
      }
      if (stale()) return;
      let merged = applyRemoteDelta(itemsRef.current, delta, lastSyncedRef.current, pendingRef.current[table]);
      let changed = delta.length > 0;
      if (needsIdList(live.count, merged, lastSyncedRef.current, isWithinCloudRetention)) {
        const ids = await fetchAll(() => supabase.from(table).select('id').eq('user_id', uid).is('deleted_at', null));
        if (ids.error) fail(ids.error);
        const liveIds = new Set(ids.data.map(r => r.id));
        if (stale()) return;
        // Rows on the server this device has never had: the delta can't be
        // trusted, so start again with a full pull, which brings them back.
        if (findMissingIds(merged, liveIds, lastSyncedRef.current).length) {
          console.warn(`[sync] ${table}: rows missing on this device; doing a full pull`);
          return pullAndMergeRows(table, itemsRef, setLocalItems, lastSyncedRef, persistFn, true);
        }
        const removed = findRemovedIds(merged, liveIds, lastSyncedRef.current, isWithinCloudRetention);
        if (removed.length) {
          merged = applyRemoteDelta(merged, removed.map(id => ({ id, deleted: true })), lastSyncedRef.current, pendingRef.current[table]);
          changed = true;
        }
      }
      if (stale()) return;
      if (changed) {
        persistFn();
        // entries only — see the matching comment in the full path below.
        setLocalItems(table === 'entries' ? migrateEntries(merged) : cleanToilTaken(merged));
      }
      dualWrite(stateKey, { ...state, cursor: advanceCursor(state.cursor, rows) });
      markSynced();
      return;
    }
    const remoteMap = new Map();
    const failedIds = [];
    for (const row of rows) {
      if (row.deleted_at) continue;
      try { remoteMap.set(row.id, await decryptWithDataKey(dataKey, row.ciphertext)); }
      catch (e) { failedIds.push(row.id); }
    }
    // A cloud copy that can't be read (e.g. after a key reset on another
    // device) is still there — treat it as present so this device keeps its
    // own copy, rather than taking it as deleted and removing it.
    if (failedIds.length) {
      console.error(`[sync] ${failedIds.length} row(s) in ${table} couldn't be decrypted; keeping this device's copies`);
      for (const id of failedIds) { const local = itemsRef.current.find(x=>x.id===id); if (local) remoteMap.set(id, local); }
    }
    if (stale()) return;
    const merged = mergeRemoteRows(itemsRef.current, remoteMap, lastSyncedRef.current, isWithinCloudRetention, pendingRef.current[table]);
    persistFn();
    // entries only, not toil_taken — TOIL records have no CARMS-submission
    // concept to default (same reasoning as parseBackupFile). A row that's
    // never been through this locally (arriving fresh via pull, from a
    // device or a moment in this account's history that predates CARMS
    // tracking) used to skip this entirely, unlike local boot and backup
    // restore — isOtSubmitted's own undefined-means-submitted default kept
    // the dashboard's count correct either way, but the edit form reads
    // otSubmitted directly and truthy-checks it, so an unmigrated entry
    // opened for editing showed the toggle off while the dashboard already
    // counted it as submitted. lastSyncedRef above still recorded the raw,
    // unmigrated value (mergeRemoteRows sets it before this point) — same
    // deliberate choice as the settings fix, so a real migration change
    // here gets pushed back up to the server too, not just fixed locally.
    setLocalItems(table === 'entries' ? migrateEntries(merged) : cleanToilTaken(merged));
    // No rows means no server time to anchor on yet, so the cursor stays
    // empty and the next pull is full again (and just as cheap).
    dualWrite(stateKey, { cursor: advanceCursor(null, rows), fullAt: today });
    markSynced();
  }

  // Reads the server's time to learn this device's clock offset (see
  // clockOffsetFrom). A theme stamp from a device whose clock ran fast can
  // sit in the future and outrank every real pick until that time passes,
  // so one is brought back to now (and that goes up with the next push).
  async function measureClock() {
    if (!supabase || !session) return;
    try {
      const sentAt = Date.now();
      const { data, error } = await supabase.rpc('server_now');
      const off = error ? null : clockOffsetFrom(data, sentAt, Date.now());
      if (off == null) return;
      clockOffsetRef.current = off; dualWrite(KEYS.clockOffset, off);
      const serverNow = Date.now() + off;
      setSettings(s => (Number(s?.themeAt) > serverNow + 60000 ? { ...s, themeAt: serverNow } : s));
    } catch { /* offline: keep the last offset */ }
  }

  async function pullAndMergeSettings() {
    if (!supabase || !session || !dataKey) return;
    const { data: row, error } = await supabase.from('settings').select('ciphertext, updated_at').eq('user_id', session.user.id).maybeSingle();
    if (error) throw new Error(error.message || 'pull failed');
    if (!row) return;
    try {
      const remoteSettings = await decryptWithDataKey(dataKey, row.ciphertext);
      // A device that's never synced settings before (lastSyncedSettingsRef
      // still null) only has blank local defaults, not a real pending edit
      // — that's not the same case as "synced before, changed since," and
      // needs to be treated as safe to overwrite, same as no pending edit.
      // hasNoPendingLocalEdit expects undefined for "never synced" rather
      // than this ref's own null default, hence the ?? below.
      // A device with no rank set (just signed in, or reset) has nothing
      // worth protecting: real settings from the cloud always win over it.
      const blankHere = !(settingsRef.current && settingsRef.current.rank) && !!(remoteSettings && remoteSettings.rank);
      const noPendingLocalEdit = blankHere || hasNoPendingLocalEdit(settingsRef.current, lastSyncedSettingsRef.current ?? undefined);
      // See isStaleSettingsUpdate in sync.js — a pulled row can satisfy
      // hasNoPendingLocalEdit purely by coincidence if it's actually an
      // older snapshot than what this device has already established
      // (most concretely: right after Wipe All Data, whose own delayed
      // blank write can otherwise land after a person's very next edit).
      const stale = isStaleSettingsUpdate(row.updated_at, lastSettingsUpdatedAtRef.current);
      if (noPendingLocalEdit && !stale) {
        // migrateSettings used to only ever run against this device's own
        // localStorage on boot — a settings row pulled from the server
        // (or restored from an old backup, or synced down from a device
        // that's been offline across a rank/pay-point rename) skipped it
        // entirely and could write an invalid rank straight into state,
        // which the Settings screen isn't defensive enough to survive
        // rendering (see TabSettings.jsx). lastSyncedSettingsRef still
        // tracks the raw remote value, not the migrated one: if migration
        // actually changed anything, the next push cycle will see local
        // state no longer matches what's "synced" and correct the server
        // copy too, instead of every device independently and silently
        // re-discovering the same stale value forever.
        //
        // "Safe to apply" isn't the same question as "actually changed" —
        // this device's own push of a moment ago pulls right back down
        // here too (nothing excludes the device that made the edit from
        // its own pull/realtime), and this used to call saveSett
        // unconditionally regardless. migrateSettings/spreading always
        // returns a new object even when every field is identical, so
        // React can't bail the re-render out itself, and saveSett's own
        // "Saved" badge would flash a second time for an edit that had
        // already fully landed — a real, visible re-render that could
        // close whatever native <select> the person had just opened next.
        // Comparing the actual content first means a real remote change
        // still applies exactly as before; only a pure echo of this
        // device's own edit is skipped.
        // A theme picked here more recently than the cloud's stays (and,
        // now differing from what's synced, goes back up on the next push).
        const migrated = newestTheme(migrateSettings(remoteSettings), settingsRef.current);
        if (remoteSettingsChanged(migrated, settingsRef.current)) saveSett(migrated);
        lastSyncedSettingsRef.current = JSON.stringify(remoteSettings);
        persistLastSyncedSettings();
        lastSettingsUpdatedAtRef.current = row.updated_at;
        persistLastSettingsUpdatedAt();
      } else if (!stale) {
        // This device has unsent edits: keep them, but take the fields it
        // didn't touch from the other device (and a newer theme pick). The
        // merged copy then goes up with the next push.
        let base = null; try { base = lastSyncedSettingsRef.current ? JSON.parse(lastSyncedSettingsRef.current) : null; } catch { base = null; }
        const merged = mergeSettings3(base, settingsRef.current, migrateSettings(remoteSettings));
        if (remoteSettingsChanged(merged, settingsRef.current)) setSettings(merged);
      }
      markSynced();
    } catch (e) { /* undecryptable — skip */ }
  }

  // Runs the initial catch-up pull once the data key is actually ready —
  // deliberately keyed on dataKey alone, not on entries/toilTaken/settings,
  // since this should fire once per unlock, not on every local edit.
  // initialSyncDoneRef stays false for the duration of this pull so push
  // can't fire against a still-empty lastSyncedRef (see its declaration
  // above) — flipped back false first in case this is a second unlock in
  // the same session (sign out, sign back in as someone else).
  useEffect(()=>{
    if (!dataKey) { initialSyncDoneRef.current = false; return; }
    initialSyncDoneRef.current = false;
    measureClock();
    // A wipe on another device is dealt with before anything is pulled or pushed.
    checkWipe().then(()=>Promise.allSettled([
      pullAndMergeRows('entries', entriesRef, setEntries, lastSyncedEntriesRef, persistLastSyncedEntries),
      pullAndMergeRows('toil_taken', toilTakenRef, setToilTaken, lastSyncedToilRef, persistLastSyncedToil),
      pullAndMergeSettings(),
    ])).then(res=>{
      initialSyncDoneRef.current = true;
      if (res.some(r=>r.status==='rejected')) addToast("Couldn't reach the cloud. Your changes are saved on this device and will sync when you're back online.",'warn',null,6000);
      // Anything edited offline (or whose push failed) goes up now rather
      // than waiting for the next edit.
      pushAllPendingRef.current();
      // the pushes that ran (or were skipped) while this was in flight
      setTimeout(refreshUnsynced, 1500);
    });
    pruneOldCloudData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[dataKey]);

  // ── realtime ─────────────────────────────────────────────────────────────
  // Live updates from other signed-in devices while this one's also open.
  // RLS applies to realtime the same as any other query, so the filter
  // below is belt-and-braces, not the actual security boundary. On
  // (re)connect — including the very first connection — a full pull runs
  // first, closing any gap from time spent disconnected before relying on
  // the live stream for anything after that point.
  useEffect(()=>{
    if (!supabase || !session || !dataKey) return;
    const uid = session.user.id;
    // Tracks whether this is a genuine reconnect (channel dropped and came
    // back) versus the very first connection, which the dataKey-ready
    // effect above already pulled for. Re-pulling again immediately after
    // that first pull raced against the push effect it triggers — the
    // push would mark an item as synced between the two pulls, tricking
    // the second one into thinking a genuine pending local edit was safe
    // to overwrite with a stale remote copy.
    let hasConnectedOnce = false;

    const handleRowChange = async (table, itemsRef, setLocalItems, lastSyncedRef, persistFn, payload) => {
      const row = payload.new;
      if (!row) return;
      if (row.deleted_at) {
        // Only drop it if this device has seen it synced: the echo of a
        // delete that was then undone can arrive after the undo, and the
        // pull path already makes the same check (applyRemoteDelta).
        // A copy this device never synced or touched is stale: the removal wins.
        if (!lastSyncedRef.current.has(row.id) && pendingRef.current[table].has(row.id) && itemsRef.current.some(it => it.id === row.id)) return;
        setLocalItems(prev => prev.filter(it => it.id !== row.id));
        lastSyncedRef.current.delete(row.id);
        persistFn();
        markSynced();
        return;
      }
      try {
        const decrypted = await decryptWithDataKey(dataKey, row.ciphertext);
        // Unlike the two pull functions, this used to overwrite local state
        // unconditionally — a live update arriving for a row this device
        // has an unsynced (not-yet-pushed) local edit on would silently
        // discard that edit and mark it synced against the incoming value,
        // so the next push cycle wouldn't even retry it. Same
        // noPendingLocalEdit protection as pullAndMergeRows, checked
        // against the current in-memory item via itemsRef (kept live by a
        // sibling effect) rather than a stale closed-over value.
        const current = itemsRef.current.find(it => it.id === row.id);
        // Synced before but gone from this device: deleted here, with the
        // delete still on its way up. Don't bring it back (the pull paths
        // skip this case too).
        if (!current && lastSyncedRef.current.has(row.id)) return;
        if (!hasNoPendingLocalEdit(current, lastSyncedRef.current.get(row.id))) return;
        // Same checks the pull paths run: a row that fails them would
        // otherwise go in as `undefined` (or malformed) and crash the app.
        const toApply = table === 'entries' ? migrateEntries([decrypted])[0] : cleanToilTaken([decrypted])[0];
        if (!toApply || String(toApply.id) !== String(row.id)) return;
        lastSyncedRef.current.set(row.id, JSON.stringify(decrypted));
        persistFn();
        setLocalItems(prev => {
          const idx = prev.findIndex(it => it.id === row.id);
          if (idx === -1) return [...prev, toApply];
          const copy = [...prev]; copy[idx] = toApply; return copy;
        });
        markSynced();
      } catch (e) { /* undecryptable — skip */ }
    };

    const channel = supabase.channel('sync-'+uid, { config: { broadcast: { self: false } } })
      // Another device just signed out everywhere: check with the server
      // now rather than at the next minute's check. The message only
      // prompts the check; it's the server that says whether this
      // session has really ended.
      .on('broadcast', { event: 'signed-out' }, () => {
        setTimeout(() => { lastSessionCheckRef.current = 0; checkSessionStillValid(); }, 1500);
        setTimeout(() => { lastSessionCheckRef.current = 0; checkSessionStillValid(); }, 6000);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'entries', filter: `user_id=eq.${uid}` }, p => handleRowChange('entries', entriesRef, setEntries, lastSyncedEntriesRef, persistLastSyncedEntries, p))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'toil_taken', filter: `user_id=eq.${uid}` }, p => handleRowChange('toil_taken', toilTakenRef, setToilTaken, lastSyncedToilRef, persistLastSyncedToil, p))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'settings', filter: `user_id=eq.${uid}` }, async (p) => {
        const row = p.new; if (!row) return;
        try {
          const decrypted = await decryptWithDataKey(dataKey, row.ciphertext);
          // Same noPendingLocalEdit protection as handleRowChange above —
          // settings had the identical unconditional-overwrite gap.
          const blankHere = !(settingsRef.current && settingsRef.current.rank) && !!(decrypted && decrypted.rank);
          if (!blankHere && !hasNoPendingLocalEdit(settingsRef.current, lastSyncedSettingsRef.current ?? undefined)) {
            // Unsent edits here: merge field by field (see pullAndMergeSettings).
            if (isStaleSettingsUpdate(row.updated_at, lastSettingsUpdatedAtRef.current)) return;
            let base = null; try { base = lastSyncedSettingsRef.current ? JSON.parse(lastSyncedSettingsRef.current) : null; } catch { base = null; }
            const merged = mergeSettings3(base, settingsRef.current, migrateSettings(decrypted));
            if (remoteSettingsChanged(merged, settingsRef.current)) setSettings(merged);
            return;
          }
          // See isStaleSettingsUpdate in sync.js — the realtime channel
          // delivers events in the order Postgres committed them, but
          // delivery/decryption timing to THIS client isn't guaranteed to
          // preserve that order relative to this device's own later
          // pushes. A delayed echo of an older write (concretely: Wipe All
          // Data's own blank push, echoing back after a person's very next
          // edit already landed) can satisfy hasNoPendingLocalEdit purely
          // because a newer push happened to match first — this closes
          // that gap regardless of what the content check above allowed.
          if (isStaleSettingsUpdate(row.updated_at, lastSettingsUpdatedAtRef.current)) return;
          // Same migrateSettings gap as pullAndMergeSettings above — a live
          // update can carry an invalid rank/pay-point just as easily as a
          // pulled one. lastSyncedSettingsRef tracks the raw value for the
          // same reason: so a real migration gets pushed back up rather
          // than silently re-discovered on every device forever.
          lastSyncedSettingsRef.current = JSON.stringify(decrypted);
          persistLastSyncedSettings();
          lastSettingsUpdatedAtRef.current = row.updated_at;
          persistLastSettingsUpdatedAt();
          // Same "safe to apply" vs. "actually changed" gap as
          // pullAndMergeSettings above, and the one that actually matters
          // here: every settings push this device makes echoes straight
          // back over this exact channel (nothing excludes the client
          // that made the write), so this fired on literally every single
          // edit, not just races — a picked Rank landing, then its own
          // echo re-applying an equivalent object a moment later, flashing
          // "Saved" again and re-rendering right as Pay Point's dropdown
          // was likely being opened. Comparing content first means a
          // genuine change from elsewhere still applies; a pure self-echo
          // no longer does.
          const migrated = newestTheme(migrateSettings(decrypted), settingsRef.current);
          if (remoteSettingsChanged(migrated, settingsRef.current)) saveSett(migrated);
          markSynced();
        } catch (e) { /* undecryptable — skip */ }
      })
      .subscribe((status)=>{
        if (status === 'SUBSCRIBED') {
          if (hasConnectedOnce) {
            pullAndMergeRows('entries', entriesRef, setEntries, lastSyncedEntriesRef, persistLastSyncedEntries).catch(()=>{});
            pullAndMergeRows('toil_taken', toilTakenRef, setToilTaken, lastSyncedToilRef, persistLastSyncedToil).catch(()=>{});
            pullAndMergeSettings().catch(()=>{});
          }
          hasConnectedOnce = true;
        }
      });

    syncChannelRef.current = channel;
    return () => { if (syncChannelRef.current === channel) syncChannelRef.current = null; supabase.removeChannel(channel); };
  },[supabase, session, dataKey]);

  // ── persist ────────────────────────────────────────────────────────────────
  useEffect(()=>{
    dualWrite(KEYS.entries,entries);
    trackPending(pendingRef.current.entries, prevJsonRef.current.entries, entries, lastSyncedEntriesRef.current); persistPending('entries');
    pushRowChanges('entries', entries, lastSyncedEntriesRef, persistLastSyncedEntries);
  },[entries]);
  useEffect(()=>{
    dualWrite(KEYS.toilTaken,toilTaken);
    trackPending(pendingRef.current.toil_taken, prevJsonRef.current.toil_taken, toilTaken, lastSyncedToilRef.current); persistPending('toil_taken');
    pushRowChanges('toil_taken', toilTaken, lastSyncedToilRef, persistLastSyncedToil);
  },[toilTaken]);
  // Local persistence (dualWrite) stays instant — every edit is safe on
  // this device the moment it happens, same as everywhere else. The
  // network push is debounced, though: picking Rank then Pay Point right
  // after fires this effect twice in quick succession, and each push
  // round-trips to Supabase and back over realtime — even fully
  // serialized and even with the self-echo no-op check (both already
  // fixed), that's still two real network round-trips landing close
  // together for what's really one logical edit ("finish setting up my
  // rank and pay point"), and every extra round-trip is another chance
  // for timing on a slow or inconsistent connection to do something
  // unexpected. Waiting for a short pause in typing/selecting means a
  // rapid pair of picks pushes once, with the final, complete state —
  // not once per keystroke. 600ms: long enough to bridge two selects
  // picked back-to-back, short enough that a genuine pause still saves
  // promptly.
  // Found live, against a real brand-new account: this effect also runs
  // once on mount (React runs every effect after the first render, not
  // just on later changes) — with whatever `settings` happens to be at
  // that instant, which for a fresh sign-in is the blank default, before
  // pullAndMergeSettings has necessarily even resolved. Left unguarded,
  // that scheduled a real push of blank settings ~600ms after every
  // sign-in, regardless of anything the person does — and if that timer
  // landed AFTER the person's own genuine edit had already pushed
  // correctly, it silently overwrote real rank/pay-point data with blank
  // right after saving it, server-side, confirmed directly by reading the
  // row back. mountedRef skips scheduling entirely on that first run —
  // only real, later changes to settings (a genuine edit, or a legitimate
  // pull/realtime update, both of which already go through their own
  // hasNoPendingLocalEdit/remoteSettingsChanged guards) ever queue a push.
  const settingsMountedRef = useRef(false);
  // Coming back to the app (switching tabs, unlocking the phone, reopening
  // the installed app) picks up settings changed on another device straight
  // away — the theme in particular — rather than waiting for the live
  // channel to reconnect or the next manual sync.
  // Signing out on another device ends this device's login on the server, but
  // the copy here would otherwise carry on until it next renews (up to an
  // hour). Asking the server who's signed in tells it straight away: a login
  // that's been ended there signs this device out too. Network errors are
  // ignored, so being offline never signs anyone out.
  const lastSessionCheckRef = useRef(0);
  const syncChannelRef = useRef(null);
  const checkSessionStillValid = async () => {
    if (!supabase || !session) return;
    const now = Date.now(); if (now - lastSessionCheckRef.current < 15000) return;
    lastSessionCheckRef.current = now;
    try {
      const { error } = await supabase.auth.getUser();
      if (error && (error.status === 401 || error.status === 403 || error.code === 'session_not_found')) {
        try { await supabase.auth.signOut({ scope: 'local' }); } catch (_) {}
        setDataKey(null);
        clearLocalAccountData();
        addToast('You were signed out from another device', 'warn', null, 6000);
      }
    } catch (_) { /* offline: try again next time */ }
  };
  useEffect(() => {
    if (!session) return;
    checkSessionStillValid();
    const id = setInterval(() => { if (document.visibilityState === 'visible') checkSessionStillValid(); }, 60000);
    return () => clearInterval(id);
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastFgPullRef = useRef(0);
  useEffect(()=>{
    if (!session || !dataKey) return;
    const onFg = () => {
      if (document.visibilityState !== 'visible') return;
      checkSessionStillValid();
      if (!initialSyncDoneRef.current) return;
      const now = Date.now(); if (now - lastFgPullRef.current < 5000) return;
      lastFgPullRef.current = now;
      measureClock();
      checkWipe().then(cleared => { if (!cleared) pullAndMergeSettings().catch(()=>{}); });
    };
    document.addEventListener('visibilitychange', onFg);
    window.addEventListener('focus', onFg);
    return () => { document.removeEventListener('visibilitychange', onFg); window.removeEventListener('focus', onFg); };
  },[session, dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const pushSettingsDebounceRef = useRef(null);
  useEffect(()=>{
    dualWrite(KEYS.settings,settings);
    if (!settingsMountedRef.current) { settingsMountedRef.current = true; return; }
    if (pushSettingsDebounceRef.current) clearTimeout(pushSettingsDebounceRef.current);
    pushSettingsDebounceRef.current = setTimeout(()=>{ pushSettingsChange(settings); }, 600);
    return () => clearTimeout(pushSettingsDebounceRef.current);
  },[settings]);

  // ── auth session ──────────────────────────────────────────────────────────
  // Checks for an existing session once on mount, then stays subscribed for
  // sign-in/sign-out events for the lifetime of the app. A signed-in session
  // is now required — there's no local-only bypass.
  // Re-runs when `supabase` itself changes (null → the real client, once the
  // dynamic import above resolves) rather than only on mount — otherwise
  // this fires once while supabase is still mid-import, reads it as "not
  // configured" via the guard below, and permanently skips the entire auth
  // flow for every real user. hasSupabaseConfig (known synchronously, no
  // import needed) is what actually distinguishes "still loading" from
  // "genuinely unconfigured" here.
  useEffect(()=>{
    if (!hasSupabaseConfig) { setAuthLoading(false); return; }
    if (!supabase) return; // still importing — keep the loading state up
    let cancelled = false;
    supabase.auth.getSession().then(({data})=>{
      if (cancelled) return;
      setSession(data.session);
      setAuthLoading(false);
    }).catch(()=>{
      // Offline or unreachable — fall through to the auth gate rather than
      // hang on "Loading…" forever.
      if (cancelled) return;
      setSession(null);
      setAuthLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession)=>{
      // Clicking the emailed reset link lands here as a PASSWORD_RECOVERY
      // event, with a real (temporary) session attached. Without this
      // check that session would satisfy the normal !session gate check
      // below and drop the person straight into the main app with their
      // old password still active — the whole point of the reset link is
      // to make them set a new one first.
      if (event === 'PASSWORD_RECOVERY') setPasswordRecoveryMode(true);
      // A null session here means this device no longer has a valid one —
      // an explicit sign-out (handleSignOut already calls this itself, so
      // this is a harmless repeat there), a rejected/expired refresh token,
      // or a session revoked/superseded elsewhere. Whatever the cause, the
      // same clean-slate reasoning applies: see clearLocalAccountData's own
      // comment. Also correct — a no-op — on a fresh device that's never
      // signed in at all, since local state is already blank there.
      // The one exception is justDeletedAccountRef (see its own comment) —
      // account deletion also ends the session this way, but there's no
      // server copy left to justify clearing the local one too.
      if (!newSession) {
        if (!justDeletedAccountRef.current) clearLocalAccountData();
        justDeletedAccountRef.current = false;
      } else {
        // A different person signing in on this device (from the unlock
        // screen, say) never produces a null session in between, so the
        // previous person's shifts used to stay on screen and anything not
        // yet synced got uploaded into the new account. The device remembers
        // whose data it holds and wipes it when someone else signs in.
        const uid = newSession.user?.id;
        const owner = dualRead(KEYS.owner, null);
        if (uid && owner && owner !== uid) { setDataKey(null); clearLocalAccountData(); }
        if (uid && owner !== uid) dualWrite(KEYS.owner, uid);
      }
      setSession(newSession);
    });
    return ()=>{ cancelled = true; listener.subscription.unsubscribe(); };
  },[supabase]);
  useEffect(()=>{ if(mainRef.current) mainRef.current.scrollTop=0; },[tab]);

  // Opening the Breakdown tab always returns to the starred default view.
  // Switching views is treated as a temporary look, not a lasting preference —
  // only the star changes what Breakdown opens on. The ref lets handleSave
  // bypass this, since it deliberately targets a specific view and entry.
  const skipBreakdownReset = useRef(false);
  const taxImpactCardRef = useRef(null);
  const scrollToTaxImpact = useRef(false); // set true only when tapped from Home's Tax Threshold card
  useEffect(()=>{
    if(tab!=='months') return;
    if(skipBreakdownReset.current){ skipBreakdownReset.current=false; return; }
    setBreakdownView(defaultBreakdownView);
    if(defaultBreakdownView==='calendar'||defaultBreakdownView==='compact') setCalPeriodIdx(currPeriodIdx>=0?currPeriodIdx:0);
  },[tab]);

  // Scrolls More.. so the Tax & 100K+ Calculator sits at the top — but only
  // right after tapping through from Home's tax bars, not on an ordinary
  // visit to More.. The small delay lets the card's just-expanded
  // content finish laying out first, so the scroll target is stable.
  useEffect(()=>{
    if(tab!=='settings' || !scrollToTaxImpact.current) return;
    scrollToTaxImpact.current = false;
    setTimeout(()=>{ taxImpactCardRef.current?.scrollIntoView({behavior:'auto',block:'start'}); }, 60);
  },[tab]);

  // Collapse every expandable More.. card the moment the person leaves the
  // More.. tab, so it's back to a clean, collapsed state next time they
  // arrive — rather than remembering whatever was left open. Same idea for
  // the Home tab's graph toggle.
  const prevTabRef = useRef(tab);
  useEffect(()=>{
    if(prevTabRef.current==='settings' && tab!=='settings'){
      setTaxImpactExpanded(false);
      setTaxCalcActualDetailOpen(false);
      setTaxCalcForecastDetailOpen(false);
      setConfigExpanded(false);
      setExportDataExpanded(false);
      setFinancialYearsExpanded(false);
      setDataManagementExpanded(false);
    }
    if(prevTabRef.current==='carms' && tab!=='carms'){
      setCarmsFilter('all');
    }
    prevTabRef.current = tab;
  },[tab]);

  // ── snap zoom back to default when switching tabs ───────────────────────────
  // Pinch-zoom is allowed while browsing a tab. When the person switches tabs,
  // this forces the browser to reprocess the viewport at scale=1. Simply
  // mutating the meta tag's content attribute in place is often ignored by
  // mobile browsers if they judge nothing "changed" — removing the tag from
  // the DOM and reinserting it forces a genuine reprocess, which is the more
  // reliable version of this technique. Held briefly before restoring the
  // zoomable viewport so pinch still works next time.
  useEffect(()=>{
    const viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport || !viewport.parentNode) return;
    const parent = viewport.parentNode;
    const zoomable = 'width=device-width,initial-scale=1.0,maximum-scale=5.0,user-scalable=yes';
    const locked   = 'width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no';

    const forceReprocess = content => {
      parent.removeChild(viewport);
      viewport.setAttribute('content', content);
      parent.appendChild(viewport);
    };

    forceReprocess(locked);
    window.scrollTo(0,0);
    const t = setTimeout(()=>{ forceReprocess(zoomable); }, 450);
    return ()=>clearTimeout(t);
  },[tab]);

  // ── monthly backup reminder ──────────────────────────────────────────────────
  // Optional and dismissible — never blocks the app. Fires roughly every 30
  // days, measured from whichever happened more recently: an actual backup,
  // or the last time this reminder was shown/dismissed. First-ever use just
  // sets a baseline rather than nagging immediately. Monthly rather than
  // more frequent, since data now syncs to the cloud automatically — this
  // is just a periodic nudge for a downloadable hard copy, not a safety net.
  useEffect(()=>{
    if (entries.length === 0) return;
    const REMINDER_INTERVAL = 30*24*60*60*1000;
    const lastReminder = dualRead(KEYS.lastBackupReminder, null);
    const lastBackup   = dualRead(KEYS.backedUpAt, null);
    const baseline = Math.max(lastReminder||0, lastBackup||0);
    if (baseline === 0) { dualWrite(KEYS.lastBackupReminder, Date.now()); return; }
    if (Date.now() - baseline >= REMINDER_INTERVAL) setShowBackupReminder(true);
  },[]);

  const dismissBackupReminder = () => {
    dualWrite(KEYS.lastBackupReminder, Date.now());
    setBannerClosing('backup');
    setShowBackupReminder(false);
    setTimeout(()=>setBannerClosing(c=>c==='backup'?null:c), 340);
  };

  const goBackupNow = () => {
    dualWrite(KEYS.lastBackupReminder, Date.now());
    setBannerClosing('backup');
    setShowBackupReminder(false);
    setTimeout(()=>setBannerClosing(c=>c==='backup'?null:c), 340);
    setTab('settings');
    setPulseBackupBtn(true);
    setTimeout(()=>setPulseBackupBtn(false), 6000);
  };

  // ── financial year rollover ─────────────────────────────────────────────────
  // Compares the FY the person last had the app open in against today's actual
  // current FY (computed above). First-ever use just sets the baseline rather
  // than announcing a "rollover" that never happened.
  useEffect(()=>{
    const lastSeen = dualRead(KEYS.lastSeenFYYear, null);
    if (lastSeen === null) { dualWrite(KEYS.lastSeenFYYear, CURRENT_FY_YEAR); return; }
    if (lastSeen < CURRENT_FY_YEAR) setShowFYRollover(true);
  },[]);

  const dismissFYRollover = () => {
    dualWrite(KEYS.lastSeenFYYear, CURRENT_FY_YEAR);
    setBannerClosing('fy');
    setShowFYRollover(false);
    setTimeout(()=>setBannerClosing(c=>c==='fy'?null:c), 340);
  };

  // ── toasts ─────────────────────────────────────────────────────────────────
  const addToast = useCallback((msg,type='success',action=null,dur=3500,title=null)=>{
    const id=Date.now()+Math.random();
    // dur is carried onto the toast itself (not just used for the timeout
    // below) so ToastStack can render a countdown bar timed to match —
    // an actionable toast (Undo, Reload…) otherwise gives no sense of how
    // long that action stays live before it's gone.
    // dur null means it stays until its action is tapped.
    // The same message already on screen isn't shown twice: a second new
    // version arriving while the first still waits fired another "A new
    // version is ready", stacking two Reload toasts. The newer one's action
    // replaces the older's.
    setToasts(t=>{
      const i = t.findIndex(x=>x.message===msg && x.title===title);
      if (i < 0) return [...t,{id,message:msg,type,action,title,dur}];
      return action ? t.map((x,j)=>j===i?{...x,action}:x) : t;
    });
    if (dur != null) setTimeout(()=>setToasts(t=>t.filter(x=>x.id!==id)),dur);
  },[]);

  const dismissToast = useCallback(id=>setToasts(t=>t.filter(x=>x.id!==id)),[]);

  // ── offline resilience ────────────────────────────────────────────────────
  // The service worker (vite-plugin-pwa, see vite.config.js) precaches the
  // app shell so opening this with no signal shows your last-synced data
  // instead of a blank/failed load. registerType:'prompt' means an update
  // never silently swaps the running app out from under you mid-shift-entry
  // — it sits waiting until this toast's Reload is tapped. Runs once, register
  // in dev is a harmless no-op since the SW itself is production-build-only.
  useEffect(() => {
    let cancelled = false;
    import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      // updateSW(true) is the correct way to apply a waiting worker — it
      // tells that worker to skipWaiting and reloads once it's taken
      // control, rather than a plain reload that could keep serving the
      // old cached version until every other open tab closes.
      const updateSW = registerSW({
        immediate: true,
        // A tab or installed app left open for days never looked for a new
        // version, and a plain reload kept serving the old one: look again
        // each time the app comes back to the front.
        onRegisteredSW(_url, reg) {
          if (!reg) return;
          let last = 0;
          const check = () => { if (document.visibilityState !== 'visible' || Date.now() - last < 60000) return; last = Date.now(); reg.update().catch(()=>{}); };
          document.addEventListener('visibilitychange', check);
          window.addEventListener('focus', check);
          // A computer often keeps the tab in front all day without it ever
          // regaining focus, so also look every 15 minutes while it's showing.
          setInterval(check, 15*60000);
        },
        onNeedRefresh() {
          // Found while the app is only just opening: nothing's been typed
          // yet, so switch straight over rather than leave this device on
          // old code (an old copy is what kept undoing theme changes made on
          // other devices).
          // Computers always ask instead: people there tend to have the app
          // open in a tab for long stretches and should choose the moment.
          const computer = window.innerWidth >= 960 || window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
          if (!computer && performance.now() < 20000) { updateSW(true); return; }
          // Stays put until Reload is tapped: a 30-second window was easy to
          // miss, leaving people on the old version until the next prompt.
          addToast('New Update Available', 'update', { label: 'Reload', fn: () => updateSW(true) }, null);
        },
      });
    }).catch(() => { /* dev server / unsupported browser — app works exactly as before, just without offline caching */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveSett = s=>{ setSettings(s); setSavedBadge(true); setTimeout(()=>setSavedBadge(false),2200); };

  // ── entry calculator ───────────────────────────────────────────────────────
  // The actual math (calcEntry, crossPeriodInfo, and the
  // submitted/effective-date helpers) lives in src/lib/calc.js as plain,
  // unit-tested functions that take `settings` explicitly instead of closing
  // over component state. These are thin wrappers supplying that state, so
  // every existing call site below (`calcEntry(e)`, …)
  // is unaffected.
  // Summary and the totals ask for the same shift's figures many times per
  // render; each shift object is worked out once per settings and reused
  // (an edited shift is a new object, so it's recalculated).
  const calcEntry = useMemo(()=>{
    const cache = new WeakMap();
    return (e)=>{
      if (!e || typeof e !== 'object') return calcEntryPure(e, settings);
      let r = cache.get(e);
      if (!r) { r = calcEntryPure(e, settings); cache.set(e, r); }
      return { ...r };   // a copy, so a caller changing it can't alter the cache
    };
  }, [settings]);
  const crossPeriodInfo = useCallback((e)=>crossPeriodInfoPure(e, settings), [settings]);

  // Renders a tier's date list. Green means the shift was worked AND its
  // money counted within this same pay period — a normal, on-time
  // submission. Amber means the shift was actually worked in a different
  // pay period but its money landed here via a late submission crossing
  // a period boundary — same situation the calendar's own split-shaded
  // cell flags. A date whose money isn't counted in this period's total
  // at all (shouldn't normally occur, since only counted entries are ever
  // pushed, but kept as a safety fallback) shows in a lighter shade
  // instead. Used by both the List View and Calendar View period-
  // breakdown boxes.
  const renderDatePills = dates => dates.map((x,i)=>(
    <span key={i} style={{color: !x.counted?'#cbd5e1':x.cross?'#d97706':'#059669'}}>{x.d}{i<dates.length-1?', ':''}</span>
  ));

  // Shared by the List View entry row and the calendar day popup — same
  // four states, same colours, just a different font size for each
  // context. Extracted so the two can't quietly drift apart the way two
  // separately-maintained copies of the same logic eventually do.
  const openQuickSubmit = (e, parts) => {
    setQuickSubmit({ id:e.id, ot:!!parts.ot, pa:!!parts.pa });
    setDatePickerMonth(todayStr.slice(0,7));
    setDatePickerFor('quick');
  };
  const markQuickSubmitted = (dateStr) => {
    const q = quickSubmit; if (!q) return;
    const e0 = entries.find(x=>x.id===q.id); if (!e0) return;
    const before = { otSubmitted:e0.otSubmitted, otSubmittedDate:e0.otSubmittedDate, paSubmitted:e0.paSubmitted, paSubmittedDate:e0.paSubmittedDate };
    setEntries(prev => prev.map(e => e.id!==q.id ? e : { ...e,
      ...(q.ot ? { otSubmitted:true, otSubmittedDate:dateStr } : {}),
      ...(q.pa ? { paSubmitted:true, paSubmittedDate:dateStr } : {}) }));
    const what = q.ot&&q.pa ? 'Overtime and PA' : q.ot ? 'Overtime' : e0.paRate;
    addToast(`${what} marked as submitted on ${fmtD(dateStr)}`, 'undo', {label:'Undo', fn:()=>setEntries(prev=>prev.map(e=>e.id===q.id?{...e,...before}:e))}, 7000);
    haptic();
    setQuickSubmit(null);
  };
  const carmsBadge = (e, fontSize, grid=false) => {
    const c = calcEntry(e);
    // An entry with zero claimable OT hours (actual shift matched the
    // roster — logged for the record, not as an overtime claim) has
    // nothing to submit on the OT side, so it's never treated as
    // outstanding on that account — same principle as carmsOutstanding
    // and the calendar's own isFullySubmitted check.
    const hasOTHours = c.h1+c.h2+c.h3 > 0;
    const otOK = !hasOTHours || isOtSubmitted(e);
    const hasPA = e.paRate && e.paRate!=='None';
    const paOK = !hasPA || isPaSubmitted(e);
    // Normal letters in the app's own font (callers sit inside the mono
    // figures row, hence the explicit family), a touch larger than the
    // old capitals so it reads at the same weight.
    const style = {display:'inline-block',fontFamily:'var(--app-font)',fontSize:(fontSize+1.5)+'px',fontWeight:700,padding:'2px 8px',borderRadius:'7px',marginTop:'5px',marginLeft:'4px'};
    if (grid && e.date<=todayStr && (hasOTHours||hasPA)) {
      const clickable = {...style,display:'inline-flex',alignItems:'center',gap:'5px',border:'1px solid var(--border-2)',background:'var(--tint-red)',color:'var(--text-red-deep)',cursor:'pointer'};
      // Phone cards: two fixed slots so Overtime always sits on the left and
      // PA on the right, lining up card to card. A claim already in shows
      // as a quiet green tick in its slot.
      const cell = {...clickable, marginTop:0, marginLeft:0, width:'100%', boxSizing:'border-box', justifyContent:'center', padding:'5px 6px', whiteSpace:'nowrap'};
      const done = lbl => <div aria-label={`${lbl} submitted`} style={{...style, marginTop:0, marginLeft:0, display:'flex', justifyContent:'center', padding:'5px 6px', background:'var(--tint-green)', color:'var(--text-green-deep)'}}>✓ {lbl}</div>;
      const gbtn = (part, label) => <button key={part} type="button" title="Pick the date you submitted it" onClick={ev=>{ ev.stopPropagation(); openQuickSubmit(e, {[part]:true}); }} aria-label={`Submit ${label}: pick the date you submitted it`} style={cell}><Ico n="cal" s={fontSize+1} c="var(--text-red-deep)" w={2.2}/>Submit {label==='Overtime'?'overtime':label}</button>;
      return <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'6px',marginTop:'7px',width:'100%'}}>
        <div>{hasOTHours ? (otOK ? done('Overtime') : gbtn('ot','Overtime')) : null}</div>
        <div>{hasPA ? (paOK ? done(e.paRate) : gbtn('pa',e.paRate)) : null}</div>
      </div>;
    }
    if (otOK && paOK) {
      // Nothing was ever submittable on this entry at all (no OT hours,
      // no PA) — the shift is purely a record, so a "Submitted" badge
      // would be as misleading as an "outstanding" one. Show neither.
      if (!hasOTHours && !hasPA) return null;
      return <div style={{...style,background:'var(--tint-green)',color:'var(--text-green-deep)'}}>✓ Submitted</div>;
    }
    // A shift still to come can't be claimed yet: say it's planned rather
    // than flagging it red as if it were overdue.
    if (e.date > todayStr) return <div style={{...style,background:'var(--tint-blue)',color:'var(--text-blue-deep)'}}>Planned · submit {(()=>{ const w=submitWindow(e.date); if(!w) return 'once worked'; if(e.date===w.by) return `on ${w.byShort}`; const a=shortDay(e.date).split(' '), b=w.byShort.split(' '); return a[1]===b[1]?`${a[0]}–${w.byShort}`:`${shortDay(e.date)}–${w.byShort}`; })()}</div>;
    // Tapping one opens the date picker to mark that claim submitted, with
    // Overtime and PA as separate buttons so each can have its own date.
    const clickable = {...style,display:'inline-flex',alignItems:'center',gap:'5px',border:'1px solid var(--border-2)',background:'var(--tint-red)',color:'var(--text-red-deep)',cursor:'pointer'};
    const btn = (part, label) => <button key={part} type="button" title="Pick the date you submitted it" onClick={ev=>{ ev.stopPropagation(); openQuickSubmit(e, {[part]:true}); }} style={clickable}><Ico n="cal" s={fontSize+1.5} c="var(--text-red-deep)" w={2.2}/>Submit {label==='Overtime'?'overtime':label}</button>;
    return <>{!otOK&&btn('ot','Overtime')}{!paOK&&btn('pa',e.paRate)}</>;
  };

  // Desktop-only custom calendar picker for the CARMS submission-date
  // fields, in place of the native <input type="date"> which renders
  // quite small on desktop browsers. Deliberately generous sizing — this
  // exists specifically because the native picker felt too small here;
  // mobile keeps the native input untouched, where it already works well.
  // The check shown when a bulk submission date is more than six weeks
  // after the oldest shift picked — usually someone loading their history
  // who's picked today's date for claims sent in (and paid) months ago.
  const renderBulkSubmitCheck = (closing=false) => {
    const { date, oldest } = bulkSubmitCheck;
    const p = PAY_PERIODS.find(x=>date>=x.start&&date<=x.end) || generateFYPeriods(getFYStartYearFor(date)).find(x=>date>=x.start&&date<=x.end);
    const pd = p ? payDateOf(p) : null;
    const dd = x => new Date(x+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'});
    const mo = x => new Date(x+'T12:00:00').toLocaleDateString('en-GB',{month:'long'});
    const n = carmsSelectedClaimCount;
    return (
      <div role="alertdialog" aria-modal="true" aria-labelledby="bulk-check-title" onClick={ev=>ev.stopPropagation()} className={'alert-pop'+(closing?' pop-out':'')} style={{background:'var(--surface)',borderRadius:'18px',boxShadow:'0 24px 64px rgba(0,0,0,0.28)',border:'1px solid var(--border)',padding:'22px',width:'min(400px, calc(100vw - 32px))',boxSizing:'border-box'}}>
        <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'10px'}}>
          <div style={{background:'var(--tint-amber)',padding:'9px',borderRadius:'12px',flexShrink:0}}><Ico n="cal" s={18} c="#b45309"/></div>
          <div id="bulk-check-title" style={{fontWeight:900,fontSize:'16px',color:'var(--ink)'}}>Submitted on {dd(date)}?</div>
        </div>
        <div style={{fontSize:'13px',fontWeight:600,color:'var(--muted)',lineHeight:1.55}}>
          {n===1?'This shift goes':'Some of these shifts go'} back to <b style={{color:'var(--ink)'}}>{mo(oldest)}</b>. Claims are paid on the payday for the date you mark them submitted, so {n===1?'it':`all ${n} claims`} will count towards {pd?<b style={{color:'var(--ink)'}}>{dd(pd)} pay</b>:'that payday'} and won't be in your total until then.
        </div>
        <div style={{fontSize:'13px',fontWeight:600,color:'var(--muted)',lineHeight:1.55,marginTop:'8px'}}>
          {n===1?'If you sent it in earlier, pick the date you actually submitted it.':'If you sent them in earlier, pick the date you actually submitted them. You can tick and mark them in batches.'} If older claims have all been paid already, More › Config can take one total instead.
        </div>
        <div style={{display:'flex',flexDirection:'column',gap:'8px',marginTop:'16px'}}>
          <button onClick={()=>{ setBulkSubmitCheck(null); bulkMarkCarmsSubmitted(date); }} style={{background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'12px',fontWeight:800,fontSize:'14px',cursor:'pointer',fontFamily:'inherit'}}>Yes, submitted on {dd(date)}</button>
          <button onClick={()=>{ setDatePickerMonth(oldest.slice(0,7)); setBulkSubmitCheck(null); }} style={{background:'var(--surface)',color:'var(--ink)',border:'1px solid var(--border)',borderRadius:'11px',padding:'12px',fontWeight:800,fontSize:'14px',cursor:'pointer',fontFamily:'inherit'}}>Pick another date</button>
        </div>
      </div>
    );
  };
  const renderDatePickerGrid = (currentValue, onSelect, closing=false, bounds=null) => {
    const [y, m] = datePickerMonth.split('-').map(Number);
    const firstDay = new Date(y, m-1, 1);
    const daysInMonth = new Date(y, m, 0).getDate();
    const startOffset = (firstDay.getDay()+6)%7; // Monday-start week
    const monthLabel = firstDay.toLocaleDateString('en-GB',{month:'long',year:'numeric'});
    const cells = Array(startOffset).fill(null).concat(Array.from({length:daysInMonth},(_,i)=>i+1));
    const changeMonth = (delta) => {
      const d = new Date(y, m-1+delta, 1);
      setDatePickerMonth(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`);
    };
    // No paging into months where nothing can be picked.
    const ym = `${y}-${String(m).padStart(2,'0')}`;
    const noPrev = !!(bounds?.min && ym <= bounds.min.slice(0,7));
    const noNext = !!(bounds?.max && ym >= bounds.max.slice(0,7));
    return (
      <div ref={datePickerTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Choose a date" onClick={ev=>ev.stopPropagation()} className={'alert-pop'+(closing?' pop-out':'')} style={{background:'var(--surface)',borderRadius:'18px',boxShadow:'0 24px 64px rgba(0,0,0,0.28)',border:'1px solid var(--border)',padding:'22px',width:'360px',maxWidth:'calc(100vw - 32px)',boxSizing:'border-box'}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:'18px'}}>
          <button onClick={()=>changeMonth(-1)} disabled={noPrev} aria-label="Previous month" style={{background:'var(--chip-bg)',border:'none',borderRadius:'10px',width:'38px',height:'38px',cursor:noPrev?'default':'pointer',opacity:noPrev?0.35:1,display:'flex',alignItems:'center',justifyContent:'center'}}><Ico n="cL" s={18} c={BRASS}/></button>
          <div style={{fontWeight:900,fontSize:'17px',color:'var(--ink)'}}>{monthLabel}</div>
          <button onClick={()=>changeMonth(1)} disabled={noNext} aria-label="Next month" style={{background:'var(--chip-bg)',border:'none',borderRadius:'10px',width:'38px',height:'38px',cursor:noNext?'default':'pointer',opacity:noNext?0.35:1,display:'flex',alignItems:'center',justifyContent:'center'}}><Ico n="cR" s={18} c={BRASS}/></button>
        </div>
        <div style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)',textAlign:'center',marginBottom:'14px'}}>
          {datePickerForV==='quick' && quickSubmitV ? (()=>{ const qe = entries.find(x=>x.id===quickSubmitV.id); return <>Select the date you submitted {quickSubmitV.ot&&quickSubmitV.pa?'this overtime and PA':quickSubmitV.ot?'this overtime to CARMS':'this PA to PSOP'}{qe&&<span style={{display:'block',fontWeight:600,color:'var(--quiet)',marginTop:'3px'}}>{new Date(qe.date+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'})} · {qe.reason||'Shift'}</span>}</>; })() : datePickerForV==='ot' ? 'Select the date you submitted this to CARMS' : datePickerForV==='pa' ? 'Select the date you submitted this to PSOP' : datePickerForV==='carmsBulk' ? `Select the date you submitted ${carmsSelectedClaimCount} claim${carmsSelectedClaimCount!==1?'s':''}` : datePickerForV==='custom' ? (customPickerRef.current?.title||'Select a date') : (datePickerForV==='toil' ? 'Select the day you took the TOIL' : 'Select the date of this shift')}
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:'4px',marginBottom:'6px'}}>
          {['Mo','Tu','We','Th','Fr','Sa','Su'].map(d=><div key={d} style={{textAlign:'center',fontSize:'11.5px',fontWeight:800,color:'var(--quiet)',padding:'4px 0'}}>{d}</div>)}
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:'4px'}}>
          {cells.map((d,i)=>{
            if (d===null) return <div key={i}/>;
            const dateStr = `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
            const isSelected = dateStr===currentValue;
            const isToday = dateStr===todayStr;
            const isMark = !!bounds?.mark && dateStr===bounds.mark && !isSelected;   // the shift's own day, shaded
            // A claim can't be made before the shift was worked, or in the future.
            const off = !!bounds && ((bounds.min && dateStr<bounds.min) || (bounds.max && dateStr>bounds.max));
            return (
              <button key={i} disabled={off} onClick={()=>{ if (onSelect(dateStr) !== false) setDatePickerFor(null); }} style={{aspectRatio:'1',border:isToday&&!isSelected?`1.5px solid ${BRASS}`:'none',borderRadius:'10px',background:isSelected?BRASS:isMark?'var(--chip-bg)':'transparent',color:isSelected?'#fff':'var(--ink)',fontWeight:isSelected?900:700,fontSize:'14.5px',cursor:off?'default':'pointer',opacity:off?0.3:1,fontFamily:'inherit'}}>{d}</button>
            );
          })}
        </div>
      </div>
    );
  };


  // ── derived totals ─────────────────────────────────────────────────────────
  // Includes an entry if its shift date, OR either component's effective
  // (submission) date, falls in this financial year — a shift worked right
  // at the end of one FY but not submitted until the next needs to still be
  // visible here so its pay gets attributed to the FY it actually lands in.
  const fyEntries = useMemo(()=>entries.filter(e=>
    (e.date>=FY_START&&e.date<=FY_END) ||
    (effectiveOtDate(e)>=FY_START&&effectiveOtDate(e)<=FY_END) ||
    (effectivePaDate(e)>=FY_START&&effectivePaDate(e)<=FY_END) ||
    (paPayDate(e)>=FY_START&&paPayDate(e)<=FY_END)
  ),[entries]);
  const yearsWithData = useMemo(()=>{
    const set = new Set();
    entries.forEach(e=>set.add(getFYStartYearFor(e.date)));
    return [...set].filter(y=>y<CURRENT_FY_YEAR).sort((a,b)=>b-a);
  },[entries]);

  // TOIL expires three months after it's banked (lib/toilExpiry.js). What's
  // left then is paid as overtime, so it joins the pay figures as a claim
  // submitted the day it expired. Kept out of every list of shifts.
  const toilBatches = useMemo(()=>toilBatchesFor({ entries, toilTaken, today: todayStr, calc: calcEntry, isSubmitted: isOtSubmitted, bankedOn: effectiveOtDate, mult: RATE_TIER_MULT }),[entries, toilTaken, todayStr, calcEntry]);
  const toilPayEntries = useMemo(()=>expiredToilPayEntries(toilBatches, RATE_TIER_MULT),[toilBatches]);

  const totals = useMemo(()=>{
    const hasPay = !!(settings.rank && settings.service);

    // One pay month = one PAYE tax month (pay lands on the 20th, or the Friday
    // before at a weekend, so April
    // pay is month 1 and March pay month 12) — see lib/payroll.js. Shifts
    // stay in the pay month their own dates put them in; money lands in the
    // pay month of its claim date.
    const periodBreakdown = buildPayYear({ periods: PAY_PERIODS, entries: [...fyEntries, ...toilPayEntries], settings });
    let totalHrs = 0;
    // Hours worked so far: planned (future) shifts wait until they're worked,
    // the same as every other hours figure on the Summary tab.
    fyEntries.forEach(e=>{ if (e.date>=FY_START && e.date<=FY_END && e.date<=todayStr) { const c=calcEntry(e); totalHrs += c.h1+c.h2+c.h3; } });
    const totalGross = periodBreakdown.reduce((s,pb)=>s+pb.combinedGross,0);
    const totalNet   = periodBreakdown.reduce((s,pb)=>s+pb.combinedNet,0);

    const getP=i=>{
      if(i<0||i>=periodBreakdown.length) return null;
      const pb=periodBreakdown[i];
      return{month:pb.month,start:pb.start,end:pb.end,gross:pb.combinedGross,net:pb.combinedNet};
    };

    // ── this tax year ─────────────────────────────────────────────────────
    // The tax year runs 6 April to 5 April and its paydays are April pay to
    // March pay — so between the new pay year starting (early February)
    // and 6 April, the tax year still running is last pay year's.
    const taxYearStart = getUKTaxYearStart(todayStr);
    const taxFY = Number(taxYearStart.slice(0,4));
    const taxPeriods = taxFY===CURRENT_FY_YEAR ? PAY_PERIODS : generateFYPeriods(taxFY);
    const taxYearMonths = taxFY===CURRENT_FY_YEAR ? periodBreakdown : buildPayYear({ periods: taxPeriods, entries: [...entries, ...toilPayEntries], settings });
    const taxYearDaysElapsed = Math.max(0, (new Date(todayStr) - new Date(taxYearStart)) / 86400000);

    // "So far" = the paydays that have been and gone: salary, allowances,
    // overtime and PA alike, each exactly as on that month's payslip.
    // Overtime claimed for a payday still to come is "on its way".
    const paidMonths = hasPay ? taxYearMonths.filter(pb=>pb.payDate<=todayStr) : [];
    const upcoming   = taxYearMonths.filter(pb=>pb.payDate>todayStr);
    const sum = (list, f) => list.reduce((s,pb)=>s+f(pb),0);
    const salaryYTD = sum(paidMonths, pb=>pb.salary);
    const salaryNetYTD = sum(paidMonths, pb=>pb.salaryNet);
    const lwYTD     = sum(paidMonths, pb=>pb.lw);
    const laYTD     = sum(paidMonths, pb=>pb.la);
    const lwNetYTD  = sum(paidMonths, pb=>pb.lwNet);
    const laNetYTD  = sum(paidMonths, pb=>pb.laNet);
    const otPaidGross = sum(paidMonths, pb=>pb.ot),  otPaidNet = sum(paidMonths, pb=>pb.otResult.net);
    const paPaidGross = sum(paidMonths, pb=>pb.pa),  paPaidNet = sum(paidMonths, pb=>pb.paResult.net);
    const onItsWayGross = sum(upcoming, pb=>pb.combinedGross), onItsWayNet = sum(upcoming, pb=>pb.combinedNet);
    // ...and which payday each part of it lands on, so it's clear why it
    // isn't in the total yet.
    const onItsWayByPayday = upcoming.filter(pb=>pb.combinedGross>0.005).map(pb=>({ payDate:pb.payDate, gross:pb.combinedGross, net:pb.combinedNet }));
    const importedYTD = sum(paidMonths, pb=>pb.imported||0);
    // Pay from a previous force this tax year (More › Config › moved
    // forces): the P45's pay and tax, once its leaving date has passed. It's
    // taxable pay (after pension) and a P45 has no NI, so its "net" is pay
    // less tax.
    const p45 = hasPay ? p45ForTaxYear(settings, taxYearStart) : null;
    const prevForcePay = p45 && p45.leaving <= todayStr ? p45.pay : 0;
    const prevForceTax = p45 && p45.leaving <= todayStr ? p45.tax : 0;
    const combinedGrossYTD = sum(paidMonths, pb=>pb.monthGross) + prevForcePay;
    const pensionYTD = sum(paidMonths, pb=>pb.periodPension);
    // Salary sacrifice lowers taxable pay too (and so the £100k taper).
    const taxableGrossYTD = Math.max(0, combinedGrossYTD - pensionYTD - sum(paidMonths, pb=>pb.sacrifice||0));
    const ytdTax = sum(paidMonths, pb=>pb.monthTax) + prevForceTax;
    const ytdNI  = sum(paidMonths, pb=>pb.monthNI);
    const combinedNetYTD = sum(paidMonths, pb=>pb.monthNet) + prevForcePay - prevForceTax;
    const taxYearFraction = Math.max(1, paidMonths.length)/12;

    // Full tax year: all twelve monthly payments.
    const salaryAnnualTotal = hasPay ? sum(taxYearMonths, pb=>pb.salary) : 0;

    // ── full-year forecast ─────────────────────────────────────────────────
    // Salary is known for all twelve paydays. Overtime and PA: what's been
    // claimed, plus the rest of the year at the pace so far (measured over
    // the share of the pay year's shifts already worked), spread across the
    // paydays still to come. Each month is then run as a payslip, so NI is
    // worked out month by month, as it's actually charged.
    const claimedAll = sum(taxYearMonths, pb=>pb.combinedGross);
    const shiftDays = daysInclusive(taxPeriods[0].start, todayStr<=taxPeriods[11].end ? todayStr : taxPeriods[11].end);
    const shiftYearFraction = Math.max(1/12, Math.min(1, shiftDays/364));
    const projectedExtras = Math.max(0, claimedAll/shiftYearFraction - claimedAll);
    const forecastYear = hasPay ? runPayYear({ periods: taxPeriods, settings, money: taxYearMonths.map(pb=>({
      ot: pb.combinedGross + (upcoming.length && pb.payDate>todayStr ? projectedExtras/upcoming.length : 0), pa:0, parts:[],
    })) }) : [];
    const projectedAnnualGross = hasPay ? sum(forecastYear, pb=>pb.monthGross) + (p45 ? p45.pay : 0) : 0;

    // What planned (future-dated) shifts should add, shown as "expected" in
    // its own colour and never mixed into the real totals: the pay year is
    // run again with each planned shift treated as claimed on its own date,
    // and the difference per pay month is what it should bring. Assumes the
    // shift is worked as planned and claimed before that payday.
    const pence = x => Math.round(x*100)/100;
    const expected = periodBreakdown.map(()=>({ gross:0, net:0, n:0, hrs:0 }));
    const planned = fyEntries.filter(e=>e.date>todayStr && e.date<=FY_END && calcEntry(e).gross>0);
    if (hasPay && planned.length) {
      const asClaimed = fyEntries.map(e=>e.date>todayStr ? { ...e, otSubmitted:true, otSubmittedDate:e.date, paSubmitted:true, paSubmittedDate:e.date } : e);
      const withPlanned = buildPayYear({ periods: PAY_PERIODS, entries: [...asClaimed, ...toilPayEntries], settings });
      withPlanned.forEach((pb,i)=>{ expected[i].gross = pence(pb.combinedGross - periodBreakdown[i].combinedGross); expected[i].net = pence(pb.combinedNet - periodBreakdown[i].combinedNet); });
      planned.forEach(e=>{ const i = PAY_PERIODS.findIndex(p=>e.date>=p.start&&e.date<=p.end); if (i>=0) { const c = calcEntry(e); expected[i].n++; expected[i].hrs += c.h1+c.h2+c.h3; } });
    }
    const expectedYear = { gross: pence(sum(expected, x=>x.gross)), net: pence(sum(expected, x=>x.net)), n: planned.length, hrs: sum(expected, x=>x.hrs) };

    // What each pay month's worked-but-unclaimed overtime and PA would add
    // once claimed today — the Shifts view's "To submit" line. Worked out a
    // month at a time, so each month's figure stands on its own.
    const baseNet = sum(periodBreakdown, pb=>pb.combinedNet);
    const toSubmit = PAY_PERIODS.map(p=>{
      let gross = 0, n = 0;
      const open = new Set();
      fyEntries.forEach(e=>{
        if (e.date<p.start || e.date>p.end || e.date>todayStr) return;
        const c = calcEntry(e);
        if (c.h1+c.h2+c.h3>0 && c.ot>0 && !isOtSubmitted(e)) { gross += c.ot; n++; open.add(e.id); }
        if (c.pa>0 && !isPaSubmitted(e)) { gross += c.pa; n++; open.add(e.id); }
      });
      if (!hasPay || !open.size) return { gross: pence(gross), net: 0, n };
      const claimed = fyEntries.map(e=>!open.has(e.id) ? e : { ...e,
        ...(isOtSubmitted(e) ? {} : { otSubmitted:true, otSubmittedDate:todayStr }),
        ...(isPaSubmitted(e) ? {} : { paSubmitted:true, paSubmittedDate:todayStr }) });
      const y = buildPayYear({ periods: PAY_PERIODS, entries: [...claimed, ...toilPayEntries], settings });
      return { gross: pence(gross), net: pence(sum(y, pb=>pb.combinedNet) - baseNet), n };
    });

    return{
      totalGross, totalNet, totalHrs, periodBreakdown,
      prev:getP(currPeriodIdx-1), curr:getP(currPeriodIdx),
      salaryYTD, salaryNetYTD, lwYTD, laYTD, lwNetYTD, laNetYTD, salaryAnnualTotal,
      otPaidGross, otPaidNet, paPaidGross, paPaidNet, onItsWayGross, onItsWayNet, onItsWayByPayday, importedYTD,
      prevForcePay, prevForceTax,
      combinedGrossYTD, combinedNetYTD, pensionYTD, ytdTax, ytdNI,
      taxYearDaysElapsed, taxYearStart, taxYearFraction, taxFY,
      paidMonths, forecastYear, projectedAnnualGross,
      expected, expectedYear, toSubmit,
      // Pay after pension so far — what the £100k taper is judged against.
      taxableGrossYTD,
    };
  },[fyEntries,entries,calcEntry,settings,currPeriodIdx,todayStr,toilPayEntries]);

  // The pay month record for any date, in any pay year — this year's comes
  // straight from totals; other years are built the first time they're asked
  // for (a late claim across the year end, or an archived year's export).
  const otherPayYears = useMemo(()=>new Map(),[entries, settings, toilPayEntries]);
  const payYearFor = useCallback(fy=>{
    if (fy===CURRENT_FY_YEAR) return totals.periodBreakdown;
    if (!otherPayYears.has(fy)) otherPayYears.set(fy, buildPayYear({ periods: generateFYPeriods(fy), entries: [...entries, ...toilPayEntries], settings }));
    return otherPayYears.get(fy);
  },[totals, otherPayYears, entries, settings, toilPayEntries]);
  const payMonthFor = useCallback(d=>{
    if (!d) return null;
    return payYearFor(getFYStartYearFor(d)).find(pb=>d>=pb.start&&d<=pb.end) || null;
  },[payYearFor]);
  // What one shift adds to take-home — the difference it makes to its pay
  // month's net. Used by the day pop-up, opened months and the Log Overtime
  // preview, so all three always agree with the month totals.
  const entryNet = useCallback((e, exclude=null)=>entryNetPure({ e, settings, today: todayStr, lookup: payMonthFor, exclude }),[settings, todayStr, payMonthFor]);

  // The Tax & 100K+ Calculator's two columns, straight from the payslips:
  // Actual = paydays so far this tax year; Forecast = the whole year. Tax
  // and NI are payroll's (no £100k taper in the month); the taper's extra
  // tax, usually collected later, is worked out separately.
  const taxView = useMemo(()=>{
    if (!(settings.rank && settings.service)) return null;
    const view = (months, fraction) => {
      const add = f => months.reduce((s,pb)=>s+f(pb),0);
      const last = months[months.length-1];
      const gross = add(pb=>pb.monthGross), pension = add(pb=>pb.periodPension);
      const taxable = Math.max(0, gross - pension - add(pb=>pb.sacrifice||0));
      // The pieces behind each figure, so Full breakdown can show its workings.
      // NI is worked out on each month's pay: 8% on the part between £1,048
      // and £4,189, then 2% on the rest. The 2% part takes whatever the
      // month's rounded NI leaves, so the two always add up to it.
      const niMain = add(pb=>Math.round(0.08*Math.max(0, Math.min((pb.monthGross-(pb.sacrifice||0)), 4189) - 1048)*100)/100);
      const ni = add(pb=>pb.monthNI);
      return {
        salary: add(pb=>pb.salary), lw: add(pb=>pb.lw), la: add(pb=>pb.la), ot: add(pb=>pb.ot), pa: add(pb=>pb.pa),
        sacrifice: add(pb=>pb.sacrifice||0), niMain, niUpper: Math.max(0, ni - niMain),
        other: add(pb=>deductionsFor(settings, pb.month).after), fraction,
        gross, pension, pensionable: add(pb=>pb.pensionablePayThisPeriod), pensionRate: last ? last.pensionRate : 0,
        taxable, tax: add(pb=>pb.monthTax), ni: add(pb=>pb.monthNI), sl: add(pb=>pb.monthSL||0), net: add(pb=>pb.monthNet),
        months: months.length,
        breakdown: last ? payeTaxBreakdown(last.cumAfter, last.taxMonth, last.taxInfo) : payeTaxBreakdown(0, 1),
        taxCode: last ? last.taxCode : '1257L',
        ...taperExtra(taxable, fraction),
      };
    };
    return { actual: view(totals.paidMonths, totals.taxYearFraction), forecast: view(totals.forecastYear, 1) };
  },[settings, totals]);

  // ── CARMS outstanding claims ──────────────────────────────────────────────
  // Grouped by pay period (matching how Archived Financial Years and the
  // month pills already frame things), each entry that has anything
  // outstanding shows once, with however much of it — OT, PA, or both —
  // hasn't been submitted yet. Fully-submitted entries and entries with no
  // pay component at all (pure TOIL-only days with no PA) never appear here.
  const carmsOutstanding = useMemo(()=>{
    const groups = [];
    let totalAmount = 0, totalClaims = 0, totalOtAmount = 0, totalPaAmount = 0;
    // Every pay year with a shift in it, not just this one — a shift left
    // unclaimed when the pay year rolls over stays here until it's claimed.
    // This year's months keep their plain index (Summary matches on it);
    // earlier years' months get a "year-index" key and show their year.
    const years = [...new Set(entries.filter(e=>e.date<=todayStr).map(e=>getFYStartYearFor(e.date)))].sort((a,b)=>a-b);
    years.forEach(fy=>{ const yPeriods = fy===CURRENT_FY_YEAR ? PAY_PERIODS : generateFYPeriods(fy); yPeriods.forEach((p,pIdx)=>{
      // A shift dated in the future can't be claimed yet, so it only
      // joins this list once its date arrives.
      const pE = entries.filter(e=>e.date>=p.start&&e.date<=p.end&&e.date<=todayStr);
      const items = [];
      pE.forEach(e=>{
        const hasPA = e.paRate && e.paRate!=='None';
        const c = calcEntry(e);
        // Only overtime hours need a CARMS claim; PA needs a PSOP claim.
        const hasOTHours = c.h1 + c.h2 + c.h3 > 0;
        const otOK = !hasOTHours || isOtSubmitted(e);
        const paOK = !hasPA || isPaSubmitted(e);
        if (otOK && paOK) return; // nothing outstanding on this entry
        const otAmt = !otOK ? c.ot : 0;
        const paAmt = (hasPA && !paOK) ? c.pa : 0;
        const amount = otAmt + paAmt;
        if (amount <= 0 && otOK && paOK) return; // defensive, shouldn't happen given the check above
        // TOIL doesn't have its own submit toggle — it rides on otSubmitted,
        // same as the banking gate built earlier. An entry only has TOIL at
        // stake if it's actually taking TOIL (or a mix) AND the overtime
        // side is what's outstanding.
        const takesToil = e.takeAs==='toil' || e.takeAs==='mix';
        const toilOutstanding = !otOK && takesToil;
        const toilHrs = toilOutstanding ? c.toilBanked : 0;
        items.push({ entry: e, otOutstanding: !otOK, paOutstanding: hasPA && !paOK, toilOutstanding, toilHrs, otAmt, paAmt, amount });
        totalOtAmount += otAmt;
        totalPaAmount += paAmt;
      });
      if (items.length) {
        const periodTotal = items.reduce((s,it)=>s+it.amount,0);
        groups.push({ period: p, periodIdx: fy===CURRENT_FY_YEAR ? pIdx : `${fy}-${pIdx}`, otherYear: fy!==CURRENT_FY_YEAR, items, periodTotal });
        totalAmount += periodTotal;
        // Overtime and TOIL share one toggle (otSubmitted) so they count as
        // a single item together; PA is independent and counts separately —
        // a day with both outstanding is genuinely two claims to submit,
        // not one, since they go to two different systems (CARMS/PSOP).
        totalClaims += items.reduce((s,it)=>s+(it.otOutstanding?1:0)+(it.paOutstanding?1:0),0);
      }
    }); });
    const otClaims = groups.reduce((s,g)=>s+g.items.filter(it=>it.otOutstanding).length,0);
    const paClaims = groups.reduce((s,g)=>s+g.items.filter(it=>it.paOutstanding).length,0);
    return { groups, totalAmount, totalClaims, otClaims, paClaims, totalOtAmount, totalPaAmount, periodCount: groups.length };
  },[entries, calcEntry, todayStr]);

  // Which subset of the outstanding list is currently shown — All /
  // Overtime / PA. Overtime and PA are inclusive of each other (an item
  // outstanding on both counts shows under either filter), since there's
  // no longer a separate "Both" option to catch that overlap.
  const [carmsFilter, setCarmsFilter] = useState('all');
  // ── CARMS bulk submit ─────────────────────────────────────────────────────
  // The real workflow this screen exists for — submitting a stack of claims
  // to CARMS in one sitting — used to mean visiting each shift's own edit
  // screen and flipping its toggle individually, once per claim. A checkbox
  // sits on every claim row from the start (Table View redesign — no more
  // "Select Multiple Entries" mode to enter first), letting several rows
  // (or all of them, via the table's header checkbox) get marked submitted
  // together, asking for one shared submission date instead of one per shift.
  // carmsSelected maps entry id -> which of that row's own pieces were
  // actually showing (and therefore selectable) at the moment it was picked —
  // {ot,pa} rather than a flat id set, since one entry can carry both an
  // outstanding OT and PA claim, and a filtered view might only be showing
  // one of the two. Nothing here touches the existing single-tap-to-edit flow.
  const [carmsSelected, setCarmsSelected] = useState({});
  // Object.keys(carmsSelected).length counts ENTRIES, not claims — and one
  // entry can hold both an outstanding OT and PA claim selected at once (see
  // toggleCarmsClaim below), so that undercounts whenever both boxes on the
  // same shift are ticked. Every user-facing "N claim(s)" string reads from
  // this instead, so the count always matches how many claim checkboxes are
  // actually ticked, not how many shifts they belong to.
  const carmsSelectedClaimCount = countSelectedClaims(carmsSelected);
  // Toggles ONE claim-type on ONE entry — not the whole entry at once.
  // An entry with both OT and PA outstanding used to select/deselect both
  // together as a single unit, forcing them into the same bulk submission
  // even though CARMS (overtime) and PSOP (PA) are separate systems people
  // often don't submit to on the same schedule. 'key' is 'ot' or 'pa';
  // the entry drops out of carmsSelected entirely once neither is set,
  // rather than lingering as an empty {} that would still count towards
  // "N selected".
  const toggleCarmsClaim = (entryId, key) => {
    setCarmsSelected(prev => {
      const existing = prev[entryId] || {};
      const updated = {...existing, [key]: !existing[key]};
      const next = {...prev};
      if (!updated.ot && !updated.pa) delete next[entryId];
      else next[entryId] = updated;
      return next;
    });
  };
  // Unconditionally marks ONE claim as selected — used by each row's own
  // "Mark submitted" quick action, which needs to select that single claim
  // (regardless of whatever it was already set to) and immediately open the
  // shared date-confirm sheet, rather than toggling it on/off like the
  // checkbox does.
  const selectCarmsClaim = (entryId, key) => {
    setCarmsSelected(prev => ({ ...prev, [entryId]: { ...prev[entryId], [key]: true } }));
  };
  const toggleCarmsGroup = (rows) => { // rows: [{id, markers}]
    setCarmsSelected(prev => {
      // "fully selected" means every row's *required* markers (whichever of
      // ot/pa that row's own r.markers says actually applies) are already
      // set — not just that the entry has any marker at all. Otherwise a
      // row selected for PA only would count as "done" here even with its
      // own OT still outstanding, and clicking the group header would
      // deselect everything instead of finishing the job.
      const allSelected = rows.every(r => {
        const sel = prev[r.id] || {};
        return (!r.markers.ot || sel.ot) && (!r.markers.pa || sel.pa);
      });
      // r.markers only ever carries the keys actually relevant to this row
      // under whatever filter produced it (see TabCarms' required()), never
      // an explicit false — so merging (rather than replacing) an entry's
      // existing markers here can't clobber a key this particular group
      // toggle isn't concerned with, e.g. an OT claim already selected on
      // its own while this toggle only cares about PA.
      const next = {...prev};
      rows.forEach(r => {
        const existing = prev[r.id] || {};
        if (allSelected) {
          const cleared = {...existing};
          Object.keys(r.markers).forEach(k => delete cleared[k]);
          if (cleared.ot || cleared.pa) next[r.id] = cleared; else delete next[r.id];
        } else {
          next[r.id] = {...existing, ...r.markers};
        }
      });
      return next;
    });
  };
  const openCarmsBulkConfirm = () => {
    setDatePickerMonth(todayStr.slice(0,7));
    setBulkSubmitCheck(null);
    setDatePickerFor('carmsBulk');
  };
  const bulkMarkCarmsSubmitted = (dateStr) => {
    const selectedIds = Object.keys(carmsSelected);
    if (selectedIds.length===0) return;
    // Snapshot only the fields this action is about to touch on each
    // entry, not the whole entry — matching the same "the toast can put
    // this back" convention delEntry/deleteToilTaken already use, just
    // per-field instead of whole-item since this changes several entries
    // at once rather than removing one.
    const before = {};
    entries.forEach(e => {
      const markers = carmsSelected[e.id];
      if (!markers) return;
      before[e.id] = {
        ...(markers.ot ? { otSubmitted: e.otSubmitted, otSubmittedDate: e.otSubmittedDate } : {}),
        ...(markers.pa ? { paSubmitted: e.paSubmitted, paSubmittedDate: e.paSubmittedDate } : {}),
      };
    });
    setEntries(prev => prev.map(e => {
      const markers = carmsSelected[e.id];
      if (!markers) return e;
      const updates = {};
      if (markers.ot) { updates.otSubmitted = true; updates.otSubmittedDate = dateStr; }
      if (markers.pa) { updates.paSubmitted = true; updates.paSubmittedDate = dateStr; }
      return { ...e, ...updates };
    }));
    const undoBulkSubmit = () => setEntries(prev => prev.map(e => before[e.id] ? { ...e, ...before[e.id] } : e));
    addToast(`${carmsSelectedClaimCount} claim${carmsSelectedClaimCount!==1?'s':''} marked as submitted`, 'undo', {label:'Undo', fn:undoBulkSubmit}, 7000);
    haptic();
    setDatePickerFor(null);
    setCarmsSelected({});
  };
  // Sequential numbering for the CARMS/PA list — oldest claim is #1, and the
  // numbers shift automatically as claims get submitted, since this is
  // recomputed fresh from whatever's still outstanding rather than being
  // assigned once and stuck to an entry. Numbers whatever the current filter
  // actually shows: Overtime and PA are two separate claims on the same
  // entry (matching how the CARMS/PA badge itself counts them), while TOIL
  // rides on the same toggle as Overtime and only gets its own number when
  // the TOIL filter is the one actually displaying it.
  const carmsClaimNumbers = useMemo(()=>{
    const flat = [];
    carmsOutstanding.groups.forEach(g=>{
      g.items.forEach(it=>{
        if (carmsFilter==='toil') {
          if (it.toilOutstanding) flat.push({ key: it.entry.id+'-toil', date: it.entry.date });
        } else {
          // TOIL never gets its own key here — outside the dedicated TOIL
          // filter it's shown merged into the same row as Overtime (they're
          // the same submission), so it borrows the '-ot' number rather
          // than needing one of its own.
          if (it.otOutstanding && carmsFilter!=='pa') flat.push({ key: it.entry.id+'-ot', date: it.entry.date });
          if (it.paOutstanding && carmsFilter!=='ot') flat.push({ key: it.entry.id+'-pa', date: it.entry.date });
        }
      });
    });
    flat.sort((a,b)=> a.date===b.date ? 0 : (a.date<b.date ? -1 : 1));
    const map = new Map();
    flat.forEach((f,i)=>map.set(f.key, i+1));
    return map;
  },[carmsOutstanding, carmsFilter]);

  // ── TOIL balance ───────────────────────────────────────────────────────────
  // All-time running balance: every hour ever banked as TOIL (from any logged
  // shift, in any year) minus every hour ever logged as taken. Deliberately
  // NOT scoped to the financial year the way pay figures are — TOIL carries
  // over, it doesn't reset with the tax year.
  const toilLedger = useMemo(()=>{
    const earned = entries
      .filter(e=>e.otRateTier && (parseFloat(e.toilHours)||0) > 0 && isOtSubmitted(e))
      .map(e=>{
        const worked = parseFloat(e.toilHours)||0;
        // Banked on the day the shift was claimed — that's when it joins
        // the balance — with the shift's own date in the detail if different.
        const claimed = effectiveOtDate(e);
        const workedOn = claimed!==e.date ? ` · worked ${new Date(e.date+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'})}` : '';
        return {
          id:'earn-'+e.id, entryId:e.id, date:claimed, type:'earned',
          hours: calcEntry(e).toilBanked,
          note: `${e.reason||'Shift'}`, detail: `${fmtHrs(worked)} at ${RATE_TIER_LABEL[e.otRateTier]}×${workedOn}`,
        };
      });
    const taken = toilTaken.map(t=>({
      id:'take-'+t.id, rawId:t.id, date:t.date, type:'taken',
      hours: -(parseFloat(t.hours)||0), note: t.note||'TOIL taken',
    }));
    // TOIL expires three months after it's banked; what's left then is paid
    // as overtime at the rate it was earned at (lib/toilExpiry.js).
    const batches = toilBatches;
    const byId = Object.fromEntries(batches.map(b=>[b.id,b]));
    earned.forEach(r=>{ r.expiry = byId[r.id]; });
    const expired = batches.filter(b=>b.status==='expired').map(b=>({
      id:'exp-'+b.id, entryId:b.entryId, date:b.expiresOn, type:'expired', hours:-b.expiredHours,
      note:'Expired · paid as overtime', detail:`From ${b.note}, ${new Date(b.date+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'})} · £${b.paid.toFixed(2)} in ${b.paidIn} pay`,
      paid:b.paid, paidIn:b.paidIn,
    }));
    const upcoming = batches.filter(b=>b.status==='active').sort((a,b)=>a.expiresOn.localeCompare(b.expiresOn));
    const combined = [...earned, ...taken, ...expired].sort((a,b)=>a.date.localeCompare(b.date) || (a.type===b.type?0:a.type==='earned'?-1:1) || a.id.localeCompare(b.id));
    let running = 0;
    const rows = combined.map(l=>{
      running += l.hours;
      // Snapped here, not just where it's displayed — a genuinely
      // break-even balance can drift to something like -1e-13 after
      // enough earn/take transactions, and addToilTaken's own
      // resultingBalance < 0 check (below) reads this raw number
      // directly, not through fmtHM's own display-side clamp.
      if (Math.abs(running) < 1e-6) running = 0;
      return {...l, balanceAfter:running};
    });
    // TOIL from shifts not yet marked submitted: kept out of the balance
    // (it isn't banked until it's claimed), but listed so the TOIL page can
    // show it's on its way rather than leaving it invisible.
    const pending = entries
      .filter(e=>e.otRateTier && (parseFloat(e.toilHours)||0) > 0 && !isOtSubmitted(e) && e.date<=todayStr)
      .map(e=>({ id:'pend-'+e.id, entryId:e.id, date:e.date, type:'pending', hours: calcEntry(e).toilBanked, note: `${e.reason||'Shift'}` }))
      .sort((a,b)=>b.date.localeCompare(a.date));
    const pendingHours = pending.reduce((s,p)=>s+p.hours,0);
    return { rows, balance: running, pending, pendingHours, upcoming, expired };
  },[entries, toilTaken, calcEntry, todayStr, toilBatches]);

  // ── auto-calc effects for Record Shift Times ────────────────────────────────
  // Keep the Overtime Hours figure in sync with rostered/actual times and duty
  // type, unless the person has manually overridden it (form.otAuto false) —
  // e.g. to add hours for a recall the times themselves don't capture.
  //
  // Skip the very next pass whenever a different record gets loaded into the
  // form (opening an entry to edit it, or clearing back to a blank new one).
  // Without this, the effect below reruns the instant startEdit() populates
  // the form — and if its freshly-computed figure doesn't exactly match what
  // was actually saved (e.g. a record logged before this auto-calc existed,
  // or with the Overtime Hours nudged by hand under an older app version
  // that didn't flip otAuto off), it silently overwrites the saved hours
  // right as the record opens, reading as the overtime having vanished. It
  // should only ever recalculate in response to the person actually
  // changing a time picker, never as a side effect of switching which
  // record is loaded.
  const skipAutoCalcRef = useRef(false);
  useEffect(()=>{ skipAutoCalcRef.current = true; },[editing]);

  useEffect(()=>{
    if (skipAutoCalcRef.current) { skipAutoCalcRef.current = false; return; }
    if (!form.recordShiftTimes || !form.otAuto || !form.otRateTier) return;
    const auto = Math.round(calcAutoOTHours(form)*100)/100;
    const current = parseFloat(form[form.otRateTier])||0;
    if (current===auto) return;
    setForm(f=>({ ...f, [form.otRateTier]: auto ? String(auto) : '' }));
  },[form.rosteredStart, form.rosteredEnd, form.actualStart, form.actualEnd, form.dutyType, form.otAuto, form.otRateTier, form.recordShiftTimes]);

  // Which rate tier TOIL banking applies to — in auto-calc mode this is just
  // form.otRateTier; in manual mode there's no rate-pill selector, so we look
  // at which single hours133/150/200 box actually has something in it. If
  // more than one tier is populated there's no single clear rate, so TOIL
  // doesn't apply (Take As stays hidden and any TOIL split gets reset).
  const manualSingleTier = (()=>{
    const populated = ['hours133','hours150','hours200'].filter(k=>(parseFloat(form[k])||0)>0);
    return populated.length===1 ? populated[0] : null;
  })();
  const effectiveTier = form.recordShiftTimes ? form.otRateTier : manualSingleTier;

  // Keep toilHours tracking the Pay/TOIL/Mix choice: 'pay' → 0, 'toil' → the
  // full total, 'mix' → whatever's been split, clamped if the total shrinks
  // (e.g. the overtime hours were edited down after a Mix split was made).
  useEffect(()=>{
    if (!effectiveTier) {
      if ((form.toilHours && form.toilHours!=='0') || form.takeAs!=='pay') {
        setForm(f=>({...f, toilHours:'0', takeAs:'pay'}));
      }
      return;
    }
    // in manual mode, keep otRateTier pointing at whichever tier is actually
    // populated, so the saved entry and calcEntry agree on which tier TOIL
    // was taken from
    if (form.otRateTier !== effectiveTier) { setForm(f=>({...f, otRateTier:effectiveTier})); return; }
    const total = parseFloat(form[effectiveTier])||0;
    const currentToil = parseFloat(form.toilHours)||0;
    let target = currentToil;
    if (form.takeAs==='pay') target = 0;
    else if (form.takeAs==='toil') target = total;
    else target = Math.min(currentToil, total); // mix — just clamp
    if (target!==currentToil) setForm(f=>({ ...f, toilHours: target ? String(target) : '0' }));
  },[effectiveTier, form.takeAs, form.hours133, form.hours150, form.hours200, form.toilHours, form.otRateTier]);

  // ── live form preview ──────────────────────────────────────────────────────
  // The shift's gross, and what it adds to take-home in the pay month it'll
  // land in — worked out exactly as the month totals are, so the figure here
  // is the figure you'll see once it's saved.
  const preview = useMemo(()=>{
    const e = { ...form, date: form.date||todayStr, id: editing?.id ?? '__preview__' };
    const c = calcEntry(e);
    const gross = c.gross;
    const net = gross>0 ? entryNet(e, editing||null) : 0;
    return { gross, net, toilBanked:c.toilBanked, has:gross>0||c.toilBanked>0, c };
  },[form, editing, todayStr, calcEntry, entryNet]);

  // ── handlers ───────────────────────────────────────────────────────────────
  const handleSave=()=>{
    if(!form.date){ addToast('Pick the date of this shift first.','alert'); return; }
    // Start and finish at the same time reads as a full 24 hours, which is
    // almost always a slip rather than a real shift.
    if (form.recordShiftTimes && ((form.actualStart && form.actualStart===form.actualEnd) || (form.dutyType!=='rdw' && form.rosteredStart && form.rosteredStart===form.rosteredEnd))) {
      addToast('Start and finish are the same time. Check your times.','alert'); return;
    }

    // Sense checks before anything is saved.
    const hrs = ['hours133','hours150','hours200'].map(k=>parseFloat(form[k])||0);
    const totalHrsForm = hrs.reduce((a,b)=>a+b,0);
    if (hrs.some(h=>h<0) || hrs.some(h=>h>24) || totalHrsForm>24) {
      addToast('Overtime hours must be between 0 and 24 for one shift.','alert'); return;
    }
    if (form.recordShiftTimes && form.dutyType!=='rdw' && form.actualStart && form.actualEnd && !(form.rosteredStart && form.rosteredEnd)) {
      addToast('Set your rostered times too — overtime is worked out from the difference.','alert'); return;
    }
    const toilH = form.otRateTier ? (parseFloat(form.toilHours)||0) : 0;
    if (toilH<0 || (form.otRateTier && toilH > (parseFloat(form[form.otRateTier])||0) + 1e-9)) {
      addToast("TOIL hours can't be more than the overtime hours.",'alert'); return;
    }
    const hasSomething = totalHrsForm>0 || (form.paRate && form.paRate!=='None') || (form.actualStart && form.actualEnd) || (form.comments||'').trim();
    if (!hasSomething) { addToast('Nothing to save yet — add hours, a Protection Allowance or a note.','alert'); return; }

    // One entry per date — if the date is already taken, point the person at
    // the existing record rather than silently creating a second one.
    const dupe = entries.find(e=>e.date===form.date && (!editing || e.id!==editing.id));
    if(dupe){
      const dStr = longDay(form.date);
      addToast(
        `You've already logged overtime for ${dStr}. Edit that shift instead of logging a second one.`,
        'alert',
        {label:'Edit that shift',fn:()=>startEdit(dupe)},
        8000,
        'Shift already logged'
      );
      return;
    }

    const targetDate = form.date;
    // Trim trailing whitespace so the blank line left for the cursor after
    // Record Shift Times doesn't get saved if the person never typed into it.
    const cleanForm = { ...form, comments: (form.comments||'').replace(/\s+$/,'') };

    // Past both guards, so this click is definitely going to save — show
    // the button's own checkmark confirmation for a beat before actually
    // committing the entry and navigating away (which happens instantly,
    // so without this delay the confirmation would never be seen).
    setJustSaved(true);
    haptic();
    setTimeout(() => {
      let savedId, updatedEntries;
      if(editing){
        savedId = editing.id;
        updatedEntries = entries.map(e=>e.id===editing.id?{...cleanForm,id:e.id}:e);
        // Built from the latest list, so a sync landing during the
        // confirmation pause isn't overwritten.
        setEntries(prev=>prev.map(e=>e.id===editing.id?{...cleanForm,id:e.id}:e));
        addToast('Shift updated');
      } else {
        savedId = genRecordId();
        updatedEntries = [...entries,{...cleanForm,id:savedId}];
        setEntries(prev=>[...prev,{...cleanForm,id:savedId}]);
        addToast('Shift saved');
        // nudge backup every 5 entries
        const count=(dualRead(KEYS.backupCount,0)||0)+1;
        dualWrite(KEYS.backupCount,count);
        if(count%5===0) setTimeout(()=>addToast(`${count} shifts logged — download a backup?`,'warn',{label:'Back up now',fn:handleExport},8000),800);
      }

      // Show the person the record they just saved, in whichever Breakdown view
      // they've set as their default.
      showEntryInSummary(targetDate, savedId, updatedEntries);

      if (editing) endEdit(); else { setForm({...blankForm,date:todayStr}); setEditing(null); }
      setJustSaved(false);
    }, 480);
  };

  // Opens Summary on one shift, in whichever Breakdown view is the default:
  // its day pop-up on the calendar, or scrolled to and flashed in Shifts or
  // Months. Used after saving a shift and from the TOIL ledger.
  const showEntryInSummary = (targetDate, entryId, list=entries) => {
    const periodIdx = PAY_PERIODS.findIndex(p=>targetDate>=p.start&&targetDate<=p.end);
    const period = periodIdx>=0 ? PAY_PERIODS[periodIdx] : null;
    skipBreakdownReset.current = true; // this navigation targets a specific entry

    if(defaultBreakdownView==='calendar' && period){
      setBreakdownView('calendar');
      setCalPeriodIdx(periodIdx);
      // open that day's detail popover so the entry is visible straight away
      const dEntries = list.filter(e=>e.date===targetDate);
      const dayTotals = dEntries.reduce((acc,e)=>{
        const c=calcEntry(e);
        acc.hrs += c.h1+c.h2+c.h3;
        if(e.paRate && e.paRate!=='None') acc.pa = true;
        return acc;
      },{hrs:0,pa:false});
      setSelectedCalDay({
        ds: targetDate, dEntries, periodIdx,
        totalHrs: dayTotals.hrs, hasPA: dayTotals.pa, hasOT: true,
      });
      if(mainRef.current) mainRef.current.scrollTo({top:0,behavior:'auto'});
    } else if(defaultBreakdownView==='compact' && period){
      setBreakdownView('compact');
      setCalPeriodIdx(periodIdx);
      setFocusEntryId(entryId);
      if(mainRef.current) mainRef.current.scrollTo({top:0,behavior:'auto'});
    } else {
      setBreakdownView('list');
      if(period) setExpanded(period.month);
      setFocusEntryId(entryId);
    }
    setTab('months');
  };
  // Opens Summary on one pay month, in whichever Breakdown view is the
  // default: that month on the calendar, compact or Old School view, or
  // opened and scrolled to in the list. Used by Home's Overview columns.
  const showMonthInSummary = month => {
    const idx = PAY_PERIODS.findIndex(p=>p.month===month);
    if (idx<0) return;
    skipBreakdownReset.current = true;
    setBreakdownView(defaultBreakdownView);
    if (defaultBreakdownView==='list') {
      setExpanded(month);
      setTimeout(()=>scrollToMonth(month, false), 140);
    } else {
      setCalPeriodIdx(idx);
      if(mainRef.current) mainRef.current.scrollTo({top:0,behavior:'auto'});
    }
    setTab('months');
  };
  const showEntryById = id => { const e = entries.find(x=>x.id===id); if (e) showEntryInSummary(e.date, e.id); };

  // A part-filled new shift is kept while you look elsewhere; opening a
  // saved shift to edit tucks it away and puts it back when the edit ends.
  const draftStash = useRef(null);
  const formIsBlank = f => Object.keys(blankForm).every(k => k==='date' || sameField(k, f[k], blankForm[k]));
  const startEdit=e=>{
    if (!editing && !formIsBlank(form)) draftStash.current = form;
    setForm(e); setEditing(e); setTab('add');
  };
  const endEdit = () => {
    setEditing(null);
    setForm(draftStash.current || {...blankForm,date:todayStr});
    draftStash.current = null;
  };
  // Older records can lack a field the form fills with its default, so
  // empty-ish values all count as the same.
  const sameField = (k, a, b) => {
    const n = v => (v===undefined||v===null||v===''||v===false||v==='0'||v===0||(k==='takeAs'&&v==='pay')||(k==='paRate'&&v==='None')||(k==='dutyType'&&v==='normal')) ? '' : String(v);
    return n(a)===n(b);
  };
  const editDirty = !!editing && Object.keys(blankForm).some(k => !sameField(k, form[k], editing[k]));
  // Runs go() straight away, or asks first when it would throw away edits.
  const leaveEditThen = go => {
    if (editDirty) { setDiscardAsk({ go, date: editing.date }); return; }
    if (editing) endEdit();
    go();
  };
  const delEntry=id=>{
    const d=entries.find(e=>e.id===id);
    setEntries(prev=>prev.filter(x=>x.id!==id));
    setConfirmDel(null);
    haptic();
    addToast('Shift deleted','undo',{label:'Undo',fn:()=>setEntries(prev=>[...prev,d])},7000);
  };

  const [toilTakenForm, setToilTakenForm] = useState({date:todayStr, hours:'', minutes:'00', note:''});
  const addToilTaken = () => {
    const wholeHours = parseFloat(toilTakenForm.hours)||0;
    const mins = parseInt(toilTakenForm.minutes,10)||0;
    const hrs = wholeHours + mins/60;
    if (!toilTakenForm.date || !(hrs>0)) { addToast('Enter a date and a positive number of hours.','alert'); return; }
    if (hrs>24) { addToast('That\'s more than a day. Enter up to 24 hours at a time.','alert'); return; }
    const resultingBalance = toilLedger.balance - hrs;
    setToilTaken(prev=>[...prev, { id:genRecordId(), date:toilTakenForm.date, hours:hrs, note:toilTakenForm.note||'' }]);
    setToilTakenForm({date:todayStr, hours:'', minutes:'00', note:''});
    haptic();
    if (resultingBalance < 0) {
      addToast(`Logged — balance is now ${fmtHrs(resultingBalance)} (more taken than earned)`,'warn');
    } else {
      addToast('TOIL taken logged');
    }
  };
  const deleteToilTaken = id => {
    const d = toilTaken.find(t=>t.id===id);
    setToilTaken(prev=>prev.filter(t=>t.id!==id));
    haptic();
    addToast('TOIL taken deleted','undo',{label:'Undo',fn:()=>setToilTaken(prev=>[...prev,d])},7000);
  };

  // Standard backup filename convention: OTbackup + day + 3-letter month +
  // 2-digit year. e.g. 21 Sept 2026 -> "OTbackup21Sep26"
  // Deliberately date-only: a second backup on the same day replaces the
  // first, so you keep one current file per day rather than a cluttered folder.
  const backupFileStamp = () => {
    const d = new Date();
    const pad = n => String(n).padStart(2,'0');
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${pad(d.getDate())}${months[d.getMonth()]}${String(d.getFullYear()).slice(-2)}`;
  };

  async function handleExport(){
    const now=Date.now();
    const filename = `OTbackup${backupFileStamp()}.json`;
    const json = JSON.stringify({entries,settings,toilTaken,exportedAt:new Date().toISOString()}, null, 2);

    const markSaved = () => {
      dualWrite(KEYS.backupCount,0); dualWrite(KEYS.backedUpAt,now);
      dualWrite(KEYS.lastBackupReminder,now); setPulseBackupBtn(false);
      addToast('Backup saved');
    };

    // Where supported (Chrome/Edge desktop), let the person choose the folder
    // and confirm the filename. iOS Safari doesn't implement this API, so we
    // fall back to a normal download — which on iOS still opens the share
    // sheet and lets you pick Files/iCloud anyway.
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description:'Overtime & Shift Tracker backup', accept:{ 'application/json':['.json'] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(json);
        await writable.close();
        markSaved();
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // person cancelled the dialog
        // any other failure falls through to the standard download below
      }
    }

    const blob = new Blob([json], { type:'application/json' });
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:filename}).click();
    URL.revokeObjectURL(url);
    markSaved();
  }

  // ExcelJS is a real npm dependency now (package.json), loaded via a
  // dynamic import rather than up front — Vite code-splits it into its own
  // chunk that's only fetched the first time someone actually exports a
  // spreadsheet, so its weight never lands on the main bundle. This used to
  // be a CDN <script> tag instead, from back when this app had no build
  // step at all — that stopped being true once Vite/npm came in, but left
  // this one feature needing a live internet connection in an otherwise
  // fully offline-capable PWA (everything else, including the PDF export,
  // works from what's already cached). A dynamic import's chunk is just
  // another built asset, so it's precached by the service worker
  // (vite.config.js's globPatterns already covers every built .js file)
  // exactly like the rest of the app, closing that gap. Using ExcelJS
  // specifically rather than the more common SheetJS here, because
  // SheetJS's free tier doesn't reliably write cell styling (fills, fonts)
  // into the file — confirmed by testing it directly — whereas ExcelJS's
  // free/open-source build genuinely supports it. import() itself caches
  // the resolved module after the first call, so no separate cache is
  // needed here.
  const loadExcelJSLib = async () => {
    const mod = await import('exceljs');
    return mod.default || mod;
  };

  // Exports all logged shifts as an .xlsx workbook — opens directly in
  // Excel/Google Sheets/Numbers. Gross/Net are real numeric cells here
  // (not formatted text like a CSV would need), so they sum and format
  // correctly if someone builds on top of the export in Excel.
  async function handleExportSpreadsheet(start, end, sanitise){
    const headers = [
      'Pay Month','Date','Reason','1.33× Hours','1.5× Hours','2× Hours',
      'PA Rate','Submitted','Breakdown','Gross (£)',
      'Cumulative Taxable Income Before This Shift (£)','Net (£)','Rate Applied','Notes'
    ];
    // DD/MM/YYYY as plain text — deliberately not a real date cell, since
    // date-serial conversion between JS and Excel can silently shift by a
    // day around timezone boundaries. A formatted string always shows
    // exactly what it says, with no risk of that.
    const fmtDDMMYYYY = dateStr => {
      const [y,m,d] = dateStr.split('-');
      return `${d}/${m}/${y}`;
    };
    const submittedLabel = e => {
      const hasPA = e.paRate && e.paRate!=='None';
      const otOK = isOtSubmitted(e), paOK = !hasPA || isPaSubmitted(e);
      if (otOK && paOK) return 'Yes';
      if (otOK && !paOK) return 'Overtime only (PA pending)';
      if (!otOK && paOK) return hasPA ? 'PA only (OT pending)' : 'No';
      return 'No';
    };
    // Rows follow the app exactly: money sits in the pay month of its claim
    // date, and each row's Net is its share of that month's take-home (the
    // shares add up to the month's Net shown in the app). A shift whose
    // overtime and PA were claimed in different months gets a row in each.
    // Shifts with nothing claimed yet still appear, at £0, in their own pay
    // month, so work in the window never silently vanishes.
    const inWindow = d => d!=null && (!start || d>=start) && (!end || d<=end);
    const fys = new Set();
    entries.forEach(e=>{ [e.date, effectiveOtDate(e), effectivePaDate(e), paPayDate(e)].forEach(d=>{ if (d && (!start||!end||inWindow(d))) fys.add(getFYStartYearFor(d)); }); });
    if (start) fys.add(getFYStartYearFor(start));
    if (end) fys.add(getFYStartYearFor(end));
    const payMonths = [...fys].sort((a,b)=>a-b).flatMap(fy=>payYearFor(fy));
    const monthOrder = new Map(payMonths.map((pb,i)=>[pb.month, i]));
    const rowItems = []; // { pb, e, parts:[share...] }
    payMonths.forEach(pb=>{
      const byEntry = new Map();
      partNets(pb).forEach(sh=>{
        if (!inWindow(sh.part.date)) return;
        const key = sh.part.entry.id;
        if (!byEntry.has(key)) byEntry.set(key, { pb, e: sh.part.entry, shares: [] });
        byEntry.get(key).shares.push(sh);
      });
      byEntry.forEach(v=>rowItems.push(v));
    });
    const hasRow = new Set(rowItems.map(r=>r.e.id));
    entries.forEach(e=>{
      if (hasRow.has(e.id) || !inWindow(e.date)) return;
      const pb = payMonthFor(e.date);
      if (!pb || claimedParts(e, settings).some(p=>inWindow(p.date))) return;
      rowItems.push({ pb, e, shares: [] });
    });
    rowItems.sort((x,y)=>(monthOrder.get(x.pb.month)??-1)-(monthOrder.get(y.pb.month)??-1) || x.e.date.localeCompare(y.e.date) || String(x.e.id).localeCompare(String(y.e.id)));

    const rowPeriodIdx = []; // parallel array: which pay month each data row belongs to
    const rowExactNet = []; // unrounded row nets, so each month's rows can be made to add up to its rounded total
    const rows = rowItems.map(({ pb, e, shares })=>{
      const c = calcEntry(e);
      rowPeriodIdx.push(pb.month);
      const gross = shares.reduce((s,x)=>s+x.part.amount,0);
      const net = shares.reduce((s,x)=>s+x.net,0);
      rowExactNet.push(net);
      const cumulativeBefore = shares.length ? shares[0].cumBefore : pb.cumBase;
      const hasOtHere = shares.some(x=>x.part.kind==='ot');
      const breakdownParts = [];
      if (hasOtHere) {
        if (c.payH1>0) breakdownParts.push(`${c.payH1}h at 1.33× = £${c.ot1.toFixed(2)}`);
        if (c.payH2>0) breakdownParts.push(`${c.payH2}h at 1.5× = £${c.ot2.toFixed(2)}`);
        if (c.payH3>0) breakdownParts.push(`${c.payH3}h at 2× = £${c.ot3.toFixed(2)}`);
      }
      if (shares.some(x=>x.part.kind==='pa')) breakdownParts.push(`${e.paRate}@£${c.pa.toFixed(2)}`);
      const breakdown = breakdownParts.join(' + ') || '—';
      // Hours go on the row carrying the overtime (or the £0 row), so a
      // shift split across two months doesn't count its hours twice.
      const showHours = hasOtHere || shares.length===0;
      const band = shares.length ? shares[shares.length-1].bandName : null;
      // Leading '' reserves column A for the merged, rotated pay-period
      // label set separately below — this row array only ever fills
      // columns B onward.
      return [
        '', fmtDDMMYYYY(e.date), e.reason||'',
        showHours ? (c.h1||'') : '', showHours ? (c.h2||'') : '', showHours ? (c.h3||'') : '',
        e.paRate!=='None'?e.paRate:'',
        submittedLabel(e), breakdown,
        Math.round(gross*100)/100,
        Math.round(cumulativeBefore*100)/100,
        Math.round(net*100)/100,
        band ? `${band} (${((1-net/gross)*100).toFixed(1)}% deducted)` : '',
        sanitise ? '' : (e.comments||'')
      ];
    });

    // Group the chronologically-sorted rows into consecutive blocks by pay
    // period (they're already sorted, so same-period rows are always
    // contiguous), then pad short blocks with blank rows — split before
    // and after — so the merged, rotated month label always has enough
    // vertical room to read comfortably rather than looking cramped or
    // overflowing past its own block.
    const blocks = [];
    for (let i=0; i<rows.length; i++){
      if (i===0 || rowPeriodIdx[i]!==rowPeriodIdx[i-1]) blocks.push({ pIdx: rowPeriodIdx[i], rows: [rows[i]], exact: [rowExactNet[i]] });
      else { blocks[blocks.length-1].rows.push(rows[i]); blocks[blocks.length-1].exact.push(rowExactNet[i]); }
    }
    // Rounding each row to the penny can leave a month's rows a penny away
    // from the month's own (rounded) Net; the difference goes on the
    // biggest row, so the rows always add up to the figure the app shows.
    blocks.forEach(block=>{
      const target = Math.round(block.exact.reduce((s,x)=>s+x,0)*100);
      const got = block.rows.reduce((s,r)=>s+Math.round((parseFloat(r[11])||0)*100),0);
      if (target!==got && block.rows.length) {
        let big = 0; block.rows.forEach((r,i)=>{ if ((parseFloat(r[11])||0) > (parseFloat(block.rows[big][11])||0)) big = i; });
        block.rows[big][11] = Math.round((parseFloat(block.rows[big][11])||0)*100 + (target-got))/100;
      }
    });
    const blankRow = () => Array(headers.length).fill('');
    // A period's own subtotal row — 1.33x/1.5x/2.0x hours, Gross and Net
    // summed across every real entry in that block. Everything else
    // (PA rate, submitted status, cumulative income, rate band, notes)
    // doesn't have a meaningful sum, so those stay blank.
    const totalRowFor = block => {
      const sum = colIdx => block.rows.reduce((s,r)=>s+(parseFloat(r[colIdx])||0),0);
      const row = blankRow();
      row[2] = 'Pay Month Total';
      row[3] = sum(3) || ''; row[4] = sum(4) || ''; row[5] = sum(5) || '';
      row[9] = Math.round(sum(9)*100)/100;
      row[11] = Math.round(sum(11)*100)/100;
      return row;
    };
    const expandedRows = [];
    const expandedRowPeriodIdx = []; // parallel to expandedRows — which period each row (including its padding) belongs to
    const totalRowIndices = []; // which expandedRows indices are subtotal rows, for distinct styling below
    const mergeRanges = []; // { label, startRow, endRow } — 1-indexed spreadsheet row numbers, filled in once expandedRows is built
    blocks.forEach(block => {
      const label = block.pIdx || '';
      // Rough estimate of rows needed for the rotated label to fit
      // comfortably: character count × font size × a width-to-height
      // factor for rotated proportional text, divided by the default row
      // height — deliberately generous rather than exact, since font
      // metrics vary slightly by viewer. +1 accounts for the subtotal row
      // always present at the end of the block, which also contributes
      // real height, reducing how much blank padding is actually needed.
      const minRowsNeeded = label ? Math.ceil((label.length * 10 * 0.68) / 15) : 0;
      const padTotal = Math.max(0, minRowsNeeded - (block.rows.length + 1));
      const padBefore = Math.floor(padTotal/2), padAfter = padTotal - padBefore;
      const startRow = expandedRows.length + 2; // +2: header is row 1, data starts at row 2
      for (let i=0;i<padBefore;i++) { expandedRows.push(blankRow()); expandedRowPeriodIdx.push(block.pIdx); }
      block.rows.forEach(r => { expandedRows.push(r); expandedRowPeriodIdx.push(block.pIdx); });
      expandedRows.push(totalRowFor(block)); expandedRowPeriodIdx.push(block.pIdx);
      totalRowIndices.push(expandedRows.length - 1);
      for (let i=0;i<padAfter;i++) { expandedRows.push(blankRow()); expandedRowPeriodIdx.push(block.pIdx); }
      const endRow = expandedRows.length + 1;
      if (label) mergeRanges.push({ label, startRow, endRow });
    });

    const suffix = start&&end ? `_${start}_to_${end}` : `_${localDateStr()}`;
    try {
      const ExcelJS = await loadExcelJSLib();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Overtime Records');

      ws.addRow(headers);
      expandedRows.forEach(r => ws.addRow(r));

      // Header row — grey-blue fill, white bold text, frozen so it stays
      // visible while scrolling through a long list of shifts.
      const headerRow = ws.getRow(1);
      headerRow.height = 24;
      headerRow.eachCell(cell => {
        cell.fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FF5C7C99'} };
        cell.font = { bold:true, color:{argb:'FFFFFFFF'}, size:11 };
        cell.alignment = { vertical:'middle', horizontal:'center', wrapText:true };
        cell.border = { bottom:{style:'medium',color:{argb:'FF3E5A70'}} };
      });
      ws.views = [{ state:'frozen', ySplit:1, xSplit:1 }];

      // Merge and rotate the pay-period label down column A, spanning
      // each period's own block of rows (including its padding, if any).
      mergeRanges.forEach(({label, startRow, endRow}) => {
        ws.mergeCells(`A${startRow}:A${endRow}`);
        const cell = ws.getCell(`A${startRow}`);
        cell.value = label;
        cell.alignment = { textRotation: 90, vertical:'middle', horizontal:'center' };
        cell.font = { bold:true, size:11, color:{argb:'FF3E5A70'} };
        cell.fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FFEFF5E9'} };
        cell.border = { top:{style:'thick',color:{argb:'FF5C7C99'}}, bottom:{style:'thick',color:{argb:'FF5C7C99'}}, left:{style:'thick',color:{argb:'FF5C7C99'}}, right:{style:'thick',color:{argb:'FF5C7C99'}} };
      });

      // Currency columns (J, K, L — Gross/Cumulative/Net, shifted one letter
      // left of the old layout) get the accounting
      // format — aligned £ symbol, thousands separators, a plain dash for
      // zero, matching Excel's own built-in "Accounting" look.
      const acctFmt = '_-£* #,##0.00_-;-£* #,##0.00_-;_-£* "-"??_-;_-@_-';
      const currencyCols = ['J','K','L'];
      const thinGrey = { style:'thin', color:{argb:'FFD9E2E8'} };
      // Thick border wherever the pay period changes from the row above —
      // same grey-blue as the header, so scanning down the list makes it
      // obvious which dates fall within the same pay run. Blank padding
      // rows count as belonging to their surrounding block for this check.
      const periodBoundary = { style:'thick', color:{argb:'FF5C7C99'} };

      const lastDataRow = expandedRows.length + 1;
      const totalRowSet = new Set(totalRowIndices);
      expandedRows.forEach((r, i) => {
        const row = ws.getRow(i+2);
        const isTotalRow = totalRowSet.has(i);
        // Alternating pistachio-tinted stripe for readability on longer
        // exports, rather than a plain flat white background throughout.
        const isStripe = i % 2 === 1;
        const isNewPeriod = i===0 || expandedRowPeriodIdx[i] !== expandedRowPeriodIdx[i-1];
        row.eachCell({ includeEmpty:true }, cell => {
          if (cell.col===1) return; // column A is the merged period label, styled separately above
          if (isTotalRow) {
            // Amber/gold for the period subtotal — a third, clearly distinct
            // colour from the grey-blue header and pistachio stripes, but
            // still part of the app's own established palette (the same
            // amber used for "outstanding" elsewhere), so it reads as
            // intentional rather than random.
            cell.fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FFFDF0D5'} };
            cell.font = { bold:true, color:{argb:'FF92400E'} };
            cell.border = { top:{style:'medium',color:{argb:'FFD97706'}}, bottom:thinGrey, left:thinGrey, right:thinGrey };
          } else {
            if (isStripe) cell.fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FFEFF5E9'} };
            cell.border = { top:isNewPeriod?periodBoundary:thinGrey, bottom:thinGrey, left:thinGrey, right:thinGrey };
          }
          // Reason (col 3), Breakdown (col 9) and Notes (col 14) are
          // the three fields most likely to occasionally run longer than
          // the column width comfortably allows — wrap those specifically
          // rather than truncating, so nothing needs manually expanding to read.
          cell.alignment = { vertical:'middle', wrapText: cell.col===3 || cell.col===9 || cell.col===14 };
        });
        currencyCols.forEach(col => { row.getCell(col).numFmt = acctFmt; });
        // A subtle pistachio left-border accent on fully-submitted rows —
        // ties the colour scheme to something functionally meaningful
        // rather than purely decorative. Index 8 is 'Submitted', shifted
        // one place right by the new leading Pay Period column.
        if (!isTotalRow && r[8] === 'Yes') {
          row.getCell('B').border = { ...row.getCell('B').border, left:{style:'medium',color:{argb:'FF8FBC6B'}} };
        }
      });

      // Grand total — one final row summing every real entry across the
      // whole export, not just one period. Same grey-blue as the header
      // rather than the amber used for period subtotals, so it reads as
      // the overall figure rather than another period's total.
      const grandTotalRowNum = lastDataRow + 1;
      const grandTotal = colIdx => rows.reduce((s,r)=>s+(parseFloat(r[colIdx])||0),0);
      const gtRow = ws.getRow(grandTotalRowNum);
      gtRow.getCell('C').value = 'Grand Total';
      gtRow.getCell('D').value = grandTotal(3) || '';
      gtRow.getCell('E').value = grandTotal(4) || '';
      gtRow.getCell('F').value = grandTotal(5) || '';
      gtRow.getCell('J').value = Math.round(grandTotal(9)*100)/100;
      gtRow.getCell('L').value = Math.round(grandTotal(11)*100)/100;
      gtRow.eachCell({ includeEmpty:true }, cell => {
        cell.fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FF5C7C99'} };
        cell.font = { bold:true, color:{argb:'FFFFFFFF'}, size:11 };
        cell.border = { top:{style:'thick',color:{argb:'FF3E5A70'}} };
        cell.alignment = { vertical:'middle' };
      });
      ['J','L'].forEach(col => { gtRow.getCell(col).numFmt = acctFmt; });

      // Column widths sized to the longest actual value in each column
      // (header or data), not a guess — genuinely fits the content. Uses
      // getColumn(index) explicitly rather than ws.columns.forEach, since
      // a column with no non-empty data cells (e.g. PA Rate when nothing
      // has PA, or Notes when sanitised) isn't reliably picked up by the
      // implicit columns array otherwise. Floor is 10, not 9 — confirmed
      // by direct testing that a width of exactly 9 gets silently dropped
      // by this version of the library when the file is written.
      headers.forEach((h, i) => {
        if (i===0) { ws.getColumn(1).width = 6; return; } // Pay Period column — narrow, since text is rotated
        let maxLen = String(h).length;
        for (let r=0; r<expandedRows.length; r++){
          const len = String(expandedRows[r][i] ?? '').length;
          if (len > maxLen) maxLen = len;
        }
        ws.getColumn(i+1).width = Math.min(Math.max(maxLen + 2, 10), 65);
      });

      // AutoFilter lets Excel filter/sort directly — e.g. down to just the
      // rows still pending submission. Starts at column B, not A: column A
      // is the merged, rotated Pay Period label, and merged cells inside
      // an AutoFilter range behave unreliably in Excel (a filter action can
      // hide part of a merged block while leaving the rest visible).
      ws.autoFilter = `B1:N${lastDataRow}`;

      // Print setup — landscape and fit-to-width, since this sheet is wide;
      // the header row repeats on every printed page so a multi-page
      // printout still reads correctly without it.
      ws.pageSetup = {
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left:0.4, right:0.4, top:0.5, bottom:0.5, header:0.2, footer:0.2 }
      };
      ws.pageSetup.printTitlesRow = '1:1';

      // Conditional formatting on the Submitted column — anything still
      // outstanding gets flagged in red at a glance, without needing to
      // scan the whole column manually. Excludes blank cells explicitly,
      // so the always-empty padding and subtotal rows aren't caught by it.
      ws.addConditionalFormatting({
        ref: `H2:H${lastDataRow}`,
        rules: [{
          type: 'expression',
          formulae: [`AND(H2<>"Yes",H2<>"")`],
          style: {
            fill: { type:'pattern', pattern:'solid', bgColor:{argb:'FFFEE2E2'} },
            font: { bold:true, color:{argb:'FFB91C1C'} }
          }
        }]
      });

      // ── Summary worksheet — a second tab giving the headline figures
      // without needing to scroll or add up the detailed sheet by hand.
      const sws = wb.addWorksheet('Summary');
      sws.getColumn(1).width = 22; sws.getColumn(2).width = 20; sws.getColumn(3).width = 20;
      sws.getColumn(4).width = 45; sws.getColumn(5).width = 12;

      const titleCell = sws.getCell('A1');
      titleCell.value = 'Overtime & Shift Tracker — Summary';
      titleCell.font = { bold:true, size:14, color:{argb:'FF0F172A'} };
      sws.mergeCells('A1:C1');
      sws.getCell('A2').value = `Generated ${new Date().toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}).replace(/\bSep\b/,'Sept')}`;
      sws.getCell('A2').font = { size:10, color:{argb:'FF64748B'} };

      const sectionHeaderStyle = cell => {
        cell.font = { bold:true, size:12, color:{argb:'FFFFFFFF'} };
        cell.fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FF5C7C99'} };
        cell.alignment = { vertical:'middle' };
      };
      const labelValueRow = (r, label, value, isCurrency) => {
        sws.getCell(`A${r}`).value = label;
        sws.getCell(`A${r}`).font = { bold:true, color:{argb:'FF0F172A'} };
        const vc = sws.getCell(`B${r}`);
        vc.value = value;
        if (isCurrency) vc.numFmt = acctFmt;
        vc.font = { color:{argb:'FF0F172A'} };
      };

      // Year to date
      sws.mergeCells('A4:C4');
      sectionHeaderStyle(sws.getCell('A4'));
      sws.getCell('A4').value = 'Year to Date';
      // The tax year this export is for — paydays so far if it's still
      // running, all twelve if it's a past year.
      const exportFY = getFYStartYearFor(end || todayStr);
      const exportPaid = payYearFor(exportFY).filter(pb=>pb.payDate<=todayStr);
      const yearLabel = `${exportFY}/${String(exportFY+1).slice(-2)}`;
      labelValueRow(5, `Gross pay, tax year ${yearLabel}`, Math.round(exportPaid.reduce((a,pb)=>a+pb.monthGross,0)*100)/100, true);
      labelValueRow(6, `Net pay, tax year ${yearLabel}`, Math.round(exportPaid.reduce((a,pb)=>a+pb.monthNet,0)*100)/100, true);
      labelValueRow(7, 'Current TOIL Balance (hrs)', Math.round(toilLedger.balance*100)/100, false);

      // By pay period — reuses the same set of periods that actually
      // appear in the detailed sheet, respecting whatever date range was
      // exported, rather than dumping the whole financial year regardless.
      let r = 9;
      sws.mergeCells(`A${r}:C${r}`);
      sectionHeaderStyle(sws.getCell(`A${r}`));
      sws.getCell(`A${r}`).value = 'By Pay Month';
      r++;
      ['Pay month','Gross (£)','Net (£)'].forEach((h,i) => {
        const c = sws.getCell(r, i+1);
        c.value = h; c.font = { bold:true, color:{argb:'FF3E5A70'} };
        c.border = { bottom:{style:'thin',color:{argb:'FFD9E2E8'}} };
      });
      r++;
      mergeRanges.forEach(({label}, i) => {
        // Gross/Net shown here are this period's SUBMITTED totals from the
        // detailed sheet's own subtotal row — matches what's actually in
        // the export, not the app's live figures which may have since moved on.
        const periodGross = blocks[i].rows.reduce((s,row)=>s+(parseFloat(row[9])||0),0);
        const periodNet = blocks[i].rows.reduce((s,row)=>s+(parseFloat(row[11])||0),0);
        sws.getCell(r,1).value = label;
        sws.getCell(r,2).value = Math.round(periodGross*100)/100; sws.getCell(r,2).numFmt = acctFmt;
        sws.getCell(r,3).value = Math.round(periodNet*100)/100; sws.getCell(r,3).numFmt = acctFmt;
        if (i%2===1) [1,2,3].forEach(c=>{ sws.getCell(r,c).fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FFEFF5E9'} }; });
        r++;
      });

      // TOIL history — the full all-time ledger, same as the TOIL tab in
      // the app itself, since TOIL carries over and isn't scoped to a tax
      // year or the date range picked for this specific export.
      r += 1;
      sws.mergeCells(`A${r}:C${r}`);
      sectionHeaderStyle(sws.getCell(`A${r}`));
      sws.getCell(`A${r}`).value = 'TOIL History (All-Time)';
      r++;
      ['Date','Type','Hours','Note','Balance After'].forEach((h,i) => {
        const c = sws.getCell(r, i+1);
        c.value = h; c.font = { bold:true, color:{argb:'FF3E5A70'} };
        c.border = { bottom:{style:'thin',color:{argb:'FFD9E2E8'}} };
      });
      r++;
      toilLedger.rows.forEach((row, i) => {
        sws.getCell(r,1).value = fmtDDMMYYYY(row.date);
        sws.getCell(r,2).value = row.type==='earned' ? 'Banked' : 'Taken';
        sws.getCell(r,3).value = Math.round(row.hours*100)/100;
        sws.getCell(r,4).value = row.detail ? `${row.note} — ${row.detail}` : row.note;
        sws.getCell(r,5).value = Math.round(row.balanceAfter*100)/100;
        if (i%2===1) [1,2,3,4,5].forEach(c=>{ sws.getCell(r,c).fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FFEFF5E9'} }; });
        r++;
      });

      const buffer = await wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'),{href:url,download:`OvertimeShiftTracker_Records${suffix}.xlsx`}).click();
      URL.revokeObjectURL(url);
      addToast('Spreadsheet exported');
    } catch (err) {
      addToast('Could not reach the spreadsheet library. Check your connection and try again.','warn',null,6000);
    }
  }

  const handleImport=ev=>{
    const input = ev.target;
    const file = input.files && input.files[0];
    if (!file) return;               // picker cancelled
    const fr=new FileReader();
    fr.onload=e=>{
      input.value = '';              // so the same file can be picked again
      let result;
      try { result = parseBackupFile(e.target.result); }
      catch (_) { result = { ok:false, error:"That backup file couldn't be read." }; }
      if (!result.ok) { addToast(result.error, 'warn', null, 6000); return; }
      let exportedAt = null;
      try { exportedAt = JSON.parse(e.target.result).exportedAt || null; } catch (_) { /* parsed above */ }
      setPendingRestore({ ...result, exportedAt });
      setRestoreConfirmOpen(true);
    };
    fr.onerror=()=>{ input.value=''; addToast("That backup file couldn't be read.", 'warn', null, 6000); };
    fr.readAsText(file);
  };

  // Replaces everything with the checked backup, keeping what was here so
  // the success message can put it straight back.
  const applyRestore = async (backupFirst) => {
    const r = pendingRestore;
    if (!r) return;
    setRestoreConfirmOpen(false);
    if (backupFirst) await handleExport();
    const before = { entries, toilTaken, settings };
    setEntries(r.entries);
    if (r.settings) setSettings(r.settings);
    setToilTaken(r.toilTaken);
    setPendingRestore(null);
    setTab('dashboard');
    const msg = r.skipped ? `Backup restored. ${r.skipped} damaged record${r.skipped!==1?'s were':' was'} skipped.` : 'Backup restored';
    addToast(msg, 'undo', { label:'Undo', fn:()=>{
      setEntries(before.entries); setToilTaken(before.toilTaken); if (before.settings) setSettings(before.settings);
      addToast('Your data is back as it was');
    } }, RESTORE_UNDO_MS);
    // Once the Undo window has closed, run a full sync so the cloud and
    // other devices pick up whichever version stuck (the restore, or what
    // was here if Undo was tapped). Reads through refs so it acts on the
    // data as it is when the timer fires, not as it was at restore time.
    clearTimeout(restoreSyncTimerRef.current);
    restoreSyncTimerRef.current = setTimeout(() => {
      restoreSyncTimerRef.current = null;
      if (sessionRef.current && !manualSyncingRef.current) handleManualSyncRef.current();
    }, RESTORE_UNDO_MS + 250);
  };
  const restoreSyncTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(restoreSyncTimerRef.current), []);

  // Clears local data as before, and — new — the same user's rows in
  // Supabase, when there's an active session. Deliberately does NOT delete
  // the auth account/email itself; that's what Delete Account is for,
  // separately. Cloud deletes are attempted first: if any of them fail,
  // local data is left untouched rather than risk local being wiped while
  // stale cloud data silently survives.
  const handleWipe = async () => {
    haptic();
    setWipingData(true);
    if (supabase && session) {
      try {
        const uid = session.user.id;
        // Stamp the wipe first, so another device that syncs in the middle
        // of it already knows to clear its copy rather than send it back.
        try {
          const { data: wipedAt } = await supabase.rpc('mark_data_wiped');
          if (wipedAt) { dualWrite(KEYS.wipeSeen, wipedAt); wipeCheckRef.current = { at: 0, p: null }; }
        } catch (e) { /* older database: wipe as before */ }
        const results = await Promise.all([
          supabase.from('entries').delete().eq('user_id', uid),
          supabase.from('toil_taken').delete().eq('user_id', uid),
          supabase.from('settings').delete().eq('user_id', uid),
        ]);
        if (results.some(r => r.error)) {
          setWipingData(false);
          addToast('Couldn\u2019t fully clear your cloud data. Check your connection and try again.', 'warn', null, 6000);
          return;
        }
      } catch (e) {
        setWipingData(false);
        addToast('Couldn\u2019t clear your cloud data. Check your connection and try again.', 'warn', null, 6000);
        return;
      }
    }
    setEntries([]); setToilTaken([]); saveSett({rank:'',service:''});
    lastSyncedEntriesRef.current.clear(); persistLastSyncedEntries();
    lastSyncedToilRef.current.clear(); persistLastSyncedToil();
    lastSyncedSettingsRef.current = null; persistLastSyncedSettings();
    lastSettingsUpdatedAtRef.current = null; persistLastSettingsUpdatedAt();
    setWipingData(false);
    setWipeConf(false);
    setTab('dashboard');
  };
  // App() never remounts across a session ending and a new one starting —
  // same component instance, same in-memory state — and entries/toilTaken/
  // settings are only ever seeded from localStorage once, on that first
  // mount. Without clearing all of it here, explicitly, this device's next
  // sign-in (same person or, on a shared device, someone else entirely)
  // would start from whatever the last session left behind rather than a
  // clean pull of its own data — recent items eventually self-correct once
  // that pull reconciles against the new account's own cloud copy, but
  // anything already past the cloud retention window has no cloud copy
  // left to reconcile against, so it would otherwise linger here
  // permanently, silently mixed into whoever signs in next. Safe to call
  // unconditionally, any time a session goes away for any reason: the real
  // data was never at risk — Supabase is the actual source of truth the
  // device re-pulls from on its own next sign-in.
  //
  // Originally lived only inside handleSignOut, reached solely by tapping
  // Sign Out — but a session can end other ways it doesn't cover (a
  // rejected/expired refresh token, a session revoked or superseded by
  // signing in elsewhere), each of which reaches onAuthStateChange with a
  // null session exactly like an explicit sign-out does, and none of which
  // used to run this. Pulled out here so both paths call the same thing.
  const clearLocalAccountData = () => {
    syncGenRef.current++;
    setEntries([]);
    setToilTaken([]);
    setSettings({ rank:'', service:'' });
    lastSyncedEntriesRef.current = new Map();
    lastSyncedToilRef.current = new Map();
    lastSyncedSettingsRef.current = null;
    lastSettingsUpdatedAtRef.current = null;
    persistLastSyncedEntries();
    persistLastSyncedToil();
    persistLastSyncedSettings();
    persistLastSettingsUpdatedAt();
    dualWrite(KEYS.entries, []);
    dualWrite(KEYS.toilTaken, []);
    dualWrite(KEYS.settings, null);
    dualWrite(KEYS.lastSyncedAt, null);
    dualWrite(KEYS.lastCloudPruneCheck, null);
    dualWrite(KEYS.pullStateEntries, null);
    dualWrite(KEYS.pullStateToilTaken, null);
    dualWrite(KEYS.owner, null);
    dualWrite(KEYS.wipeSeen, null);
    resetPending();
    setLastSyncedAt(null);
  };

  // Signs out everywhere: every device's login is ended on the server, and
  // each one clears itself the next time it opens or comes back to the front
  // (see the session check below). Offline, the server can't be reached, so
  // only this device signs out and the toast says so.
  const handleSignOut = async () => {
    if (!supabase) return;
    haptic();
    let everywhere = true;
    try {
      // Tell this account's other open devices, so they check with the
      // server in a moment (by which time this sign-out has gone through)
      // rather than at their next minute's check. Sent first: signing out
      // closes this device's connection.
      try { await syncChannelRef.current?.send({ type: 'broadcast', event: 'signed-out', payload: {} }); } catch (_) {}
      const { error } = await supabase.auth.signOut({ scope: 'global' });
      if (error) throw error;
    } catch (e) {
      everywhere = false;
      try { await supabase.auth.signOut({ scope: 'local' }); } catch (_) {}
    }
    setDataKey(null);
    clearLocalAccountData();
    if (everywhere) addToast('Signed out on all your devices', 'success');
    else addToast('Signed out on this device. Couldn\u2019t reach the server to sign out your other devices.', 'warn', null, 7000);
    // No further manual state changes needed — onAuthStateChange (in the
    // effect above) picks up the sign-out and clears session automatically,
    // which sends the app straight back to the sign-in gate.
  };

  // Permanently deletes the Supabase Auth account itself — not just this
  // device's data. This can't be done directly from the browser (deleting
  // an auth user needs the service_role key, which never ships to client
  // code), so it calls a small Edge Function that does it server-side.
  // Deleting the auth user cascades to entries/toil_taken/settings/user_keys
  // automatically via the "on delete cascade" foreign keys in the schema —
  // nothing else needs deleting here. Local data on this device is meant to
  // stay untouched — the real distinction from Wipe All Data is that this
  // removes the account and email entirely; Wipe All Data clears everything
  // (local and cloud) but leaves the same account signed in. That local
  // data used to actually get wiped anyway a moment later, once the session
  // this call tears down reached onAuthStateChange's otherwise-correct
  // "any session ending clears local data" rule — see justDeletedAccountRef
  // just below, which exists purely to stop that.
  const handleDeleteAccount = async () => {
    if (!supabase) return;
    haptic();
    setDeletingAcct(true);
    try {
      const { data, error } = await supabase.functions.invoke('delete-account');
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      justDeletedAccountRef.current = true;
      // Forces the session teardown (and the onAuthStateChange firing
      // justDeletedAccountRef exists for) to happen now, rather than
      // waiting on whatever's left of this token's lifetime before its next
      // natural refresh attempt fails. Keeps the flag's armed window as
      // short as possible — best-effort: the account is already gone
      // either way, so a failure here (the user no longer existing
      // server-side, most likely) shouldn't read as the deletion itself
      // having failed.
      try { await supabase.auth.signOut(); } catch (e) { /* account's already gone; nothing more to do here */ }
      setDataKey(null);
      setDeleteAcctConf(false);
      setDeleteAcctTyped('');
      addToast('Account deleted', 'success', null, 5000);
      // Session clears via onAuthStateChange once the token this session
      // was using no longer resolves to an existing user, same as sign-out.
    } catch (e) {
      // supabase-js's own error for this is always the same generic
      // "Edge Function returned a non-2xx status code", regardless of what
      // actually went wrong \u2014 the real reason (our own {error: "..."} body)
      // is only reachable via e.context, the raw fetch Response, which has
      // to be read separately. Without this, every failure here looks
      // identical and undiagnosable.
      let message = friendlyAuthError(e);
      if (e?.context?.json) {
        try {
          const body = await e.context.json();
          if (body?.error) message = body.error;
        } catch { /* body wasn't JSON, or already consumed \u2014 keep the generic message */ }
      }
      addToast('Couldn\u2019t delete your account. ' + message, 'warn', null, 6000);
    } finally {
      setDeletingAcct(false);
    }
  };

  // Changes the Supabase Auth password. The data encryption key itself
  // never changes -- only which password can unwrap it -- so this
  // re-wraps the SAME in-memory dataKey (already unwrapped for this whole
  // signed-in session, the same way the recovery-word "set new password"
  // flow re-wraps it under a new password) rather than touching any
  // actual data. No re-entry of the current password: a valid session is
  // already this app's bar for every other account-level action (Delete
  // Account included), so this stays consistent with that rather than
  // adding a check only here.
  const handleChangePassword = async () => {
    if (!supabase || !session || !dataKey) return;
    setChangePwError('');
    if (newPw.length < 8) { setChangePwError('Must be at least 8 characters'); return; }
    if (newPw !== newPw2) { setChangePwError('Passwords do not match'); return; }
    haptic();
    setChangingPw(true);
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password: newPw });
      if (updateErr) { setChangingPw(false); setChangePwError(friendlyAuthError(updateErr)); return; }
      const newWrap = await wrapDataKey(dataKey, newPw, PASSWORD_KDF_ITERATIONS);
      const { error: keyErr } = await supabase.from('user_keys').update({
        wrapped_dek: newWrap.wrapped,
        kek_salt: newWrap.salt,
        kek_iterations: PASSWORD_KDF_ITERATIONS,
      }).eq('user_id', session.user.id);
      if (keyErr) {
        // The Auth password DID change at this point -- only the re-wrap
        // failed. Surfacing this distinctly matters: silently calling it
        // "failed" would leave someone re-trying against an already
        // -changed password, locking themselves out for a different reason.
        setChangingPw(false);
        setChangePwError('Your password changed, but the new encryption key didn\u2019t save. Email ' + SUPPORT_EMAIL + ' before signing out.');
        return;
      }
      setChangingPw(false);
      setChangePwOpen(false);
      setNewPw(''); setNewPw2('');
      addToast('Password changed', 'success', null, 4000);
    } catch (e) {
      setChangingPw(false);
      setChangePwError(friendlyAuthError(e));
    }
  };

  // Manual "sync now" — the same pull-and-merge already used on unlock and
  // on realtime reconnect, just triggered on demand instead of waiting for
  // one of those moments. Push isn't included deliberately: local changes
  // already push themselves the moment they happen, so there's nothing a
  // manual push would do that hasn't already been attempted.
  // Every path that ends in "the app is now unlocked" — a fresh sign-in,
  // finishing recovery-secret setup, or recovering after a password reset
  // — calls this. Always landing back on Home regardless of which path got
  // here, rather than wherever `tab` happened to be left from an earlier
  // sign-out in the same session.
  const handleUnlocked = (dek) => {
    setDataKey(dek);
    setTab('dashboard');
  };

  // Hard-deletes entries/toil_taken rows older than the 3-pay-year
  // cloud retention window (see isWithinCloudRetention above) — a real
  // DELETE, not a soft-delete, since the goal is to actually reduce what's
  // stored in Supabase. The server has no way to know which rows qualify
  // on its own — dates live inside the encrypted ciphertext, not in a
  // plaintext column — so this decrypts each row client-side first,
  // decides locally, then deletes only those specific rows by id.
  // Throttled to once a month: it downloads every row to read the dates,
  // and the retention window only moves once a year. Local data is never
  // touched here.
  const pruneOldCloudData = async () => {
    if (!supabase || !session || !dataKey) return;
    const today = localDateStr();
    if ((dualRead(KEYS.lastCloudPruneCheck, null) || '').slice(0, 7) === today.slice(0, 7)) return;
    const uid = session.user.id;
    try {
      for (const table of ['entries', 'toil_taken']) {
        const { data: rows, error } = await supabase.from(table).select('id, ciphertext, deleted_at').eq('user_id', uid);
        if (error || !rows) continue;
        const idsToDelete = [];
        for (const row of rows) {
          if (row.deleted_at) continue; // already soft-deleted — not this policy's concern
          try {
            const decrypted = await decryptWithDataKey(dataKey, row.ciphertext);
            if (decrypted.date && !isWithinCloudRetention(decrypted.date)) idsToDelete.push(row.id);
          } catch (e) { /* undecryptable — leave it alone rather than guess */ }
        }
        if (idsToDelete.length > 0) {
          const { error: delError } = await supabase.from(table).delete().eq('user_id', uid).in('id', idsToDelete);
          if (delError) console.error(`[retention] failed to prune ${table}:`, delError.message || delError);
        }
      }
      dualWrite(KEYS.lastCloudPruneCheck, today);
    } catch (e) {
      console.error('[retention] prune check failed:', e.message || e);
    }
  };

  const handleManualSync = async () => {
    if (!supabase || !session || !dataKey) { addToast('You\u2019re not signed in, so there\u2019s nothing to sync.', 'warn'); return; }
    setManualSyncing(true);
    // A real sync can round-trip fast enough on a good connection that the
    // spinner is barely on screen before it's gone \u2014 easy to miss the
    // whole thing happened at all, especially right after a pull-to-
    // refresh, which used to hold its own indicator open through the sync
    // and no longer does (see the pull-to-refresh comment above). Floors
    // the spinning phase at a beat of its own regardless of how fast the
    // real work actually finishes, so it always reads as a deliberate,
    // visible action rather than a flicker.
    const minSpin = new Promise(r=>setTimeout(r, 700));
    try {
      // Send anything still waiting first (a push that failed earlier is
      // otherwise only retried on the next edit), then fetch.
      const failedPushes = (await Promise.all([
        pushRowChanges('entries', entriesRef.current, lastSyncedEntriesRef, persistLastSyncedEntries),
        pushRowChanges('toil_taken', toilTakenRef.current, lastSyncedToilRef, persistLastSyncedToil),
        settingsRef.current ? pushSettingsChange(settingsRef.current) : 0,
      ])).reduce((a,b)=>a+(b||0),0);
      if (failedPushes) throw new Error('push failed');
      await Promise.all([
        pullAndMergeRows('entries', entriesRef, setEntries, lastSyncedEntriesRef, persistLastSyncedEntries),
        pullAndMergeRows('toil_taken', toilTakenRef, setToilTaken, lastSyncedToilRef, persistLastSyncedToil),
        pullAndMergeSettings(),
        minSpin,
      ]);
      pruneOldCloudData();
      // No toast for a routine success \u2014 both Sync buttons already carry
      // the feedback themselves (icon spins while manualSyncing, then
      // swaps to a checkmark + "Synced" in green for a couple of seconds
      // below), so a toast on top would just be saying the same thing
      // twice. A failure still gets one below \u2014 that's the one case
      // actually worth interrupting for, since the button alone reverting
      // to "Sync" doesn't say anything went wrong.
      setSyncJustSucceeded(true);
      setTimeout(()=>setSyncJustSucceeded(false), 2200);
    } catch (e) {
      await minSpin; // same floor on a fast failure \u2014 Promise.all above rejects the instant one call fails, without waiting for this
      addToast("Sync failed. Check your signal and try again. Your changes are still saved on this device.", 'warn', null, 5000, 'Not synced');
    } finally {
      setManualSyncing(false);
      refreshUnsynced();
    }
  };

  // ── pull-to-refresh ──────────────────────────────────────────────────────
  // S.main already sets overscrollBehaviorY:'contain' so the browser's own
  // native pull-to-refresh never fires from inside the app — good (it would
  // reload the whole page), but it left pulling down from the top as dead
  // space that did nothing. This wires that same gesture to the existing
  // manual sync instead, rather than just continuing to eat it silently.
  // Same non-passive-touchmove + rubber-band technique as the calendar
  // swipe elsewhere in the app.
  //
  // Mobile only — desktop keeps its own always-visible sidebar Sync
  // button, so there's nothing this gesture adds there. Only meaningful
  // once signed in (there's nothing to pull from otherwise), so the
  // gesture is simply inert without a session rather than nagging with a
  // "not signed in" toast on every idle pull. Reads isWide/session/
  // manualSyncing/handleManualSync through refs, kept fresh every
  // render below, so the listener (attached once, since mainRef's node
  // itself never remounts between tab switches) never acts on stale
  // values from whichever render happened to be current when it mounted.
  const sessionRef = useRef(session);
  useEffect(()=>{ sessionRef.current = session; },[session]);
  const manualSyncingRef = useRef(manualSyncing);
  useEffect(()=>{ manualSyncingRef.current = manualSyncing; },[manualSyncing]);
  const handleManualSyncRef = useRef(handleManualSync);
  useEffect(()=>{ handleManualSyncRef.current = handleManualSync; });
  // Mobile-only — desktop's fixed sidebar already carries its own
  // persistent Sync button at all times, so there's no equivalent "nothing
  // else on screen says how to sync" gap a pull gesture is filling there.
  const isWideRef = useRef(isWide);
  useEffect(()=>{ isWideRef.current = isWide; },[isWide]);
  const [pullY, setPullY] = useState(0);
  // Exposed as real state (rather than only the gesture's own internal
  // `state.armed`) so the indicator below can actually render the two
  // phases distinctly — a plain "still pulling" look isn't the same
  // affordance as "let go now", and the only way to tell those apart
  // before was a single haptic tap, which iOS Safari can't produce at all
  // (no Vibration API there — Android Chrome only). The visual state
  // needs to carry the full story on its own, not lean on that.
  const [pullArmed, setPullArmed] = useState(false);
  const PULL_TRIGGER = 64, PULL_MAX = 92;
  // How far a raw finger movement has to travel before the resistance
  // curve below reports 1 pull-unit — tunable feel, not a hard distance.
  const PULL_RESISTANCE = 80;
  // Movement below this is a tap, not a pull.
  const PULL_DEADZONE = 12;
  useEffect(() => {
    // mainRef.current is reliably null on this effect's first (and, with
    // an empty dep array, ONLY) run: <main> itself only renders once past
    // the authLoading/AuthScreens gates further down, which resolve
    // asynchronously (a real network round-trip to Supabase) well after
    // this component's first commit. Bailing out here unconditionally, as
    // this used to, meant the listeners were never attached for anyone
    // going through a real sign-in — it only looked like it worked in
    // local-only/no-Supabase testing, where <main> happens to already
    // exist by the time this runs. Same MutationObserver wait-for-mount
    // technique as useFocusTrap.js, for the identical reason.
    let cleanedUp = false;
    let el = null;
    let observer = null;
    const state = { active:false, dragging:false, startY:0, armed:false };
    // Tracked outside React state so onEnd always has the live drag
    // position to spring from — state read from this closure would be
    // stale (these handlers are attached once, on mount).
    let pullYCur = 0;
    let cancelPullSpring = () => {};
    const onStart = (ev) => {
      // Only ever starts a pull from already scrolled-to-top — anywhere
      // else, a downward drag is just an ordinary scroll.
      if (isWideRef.current || !sessionRef.current || manualSyncingRef.current || el.scrollTop > 0) { state.active = false; return; }
      state.active = true; state.startY = ev.touches[0].clientY; state.armed = false;
    };
    const onMove = (ev) => {
      if (!state.active) return;
      const dy = ev.touches[0].clientY - state.startY;
      if (dy < 0 || el.scrollTop > 0) { state.active = false; cancelPullSpring(); pullYCur = 0; setPullY(0); setPullArmed(false); return; }
      // A finger always wobbles a few pixels during a tap. Treating that as
      // the start of a pull cancelled the tap (preventDefault) and nudged
      // the page under the finger, so buttons near the top of Home, like
      // Salary breakdown & forecast, sometimes needed several tries.
      if (!state.dragging && dy < PULL_DEADZONE) return;
      ev.preventDefault();
      if (!state.dragging) state.dragging = true;
      // Elastic resistance, not a flat multiplier with a hard cap — the
      // same shape UIScrollView's own rubber-band uses: quick to respond
      // at first, then increasingly reluctant the further past comfortable
      // it goes, easing toward PULL_MAX rather than ever slamming into it.
      // A flat clamp (the old `Math.min(PULL_MAX, dy*0.5)`) feels fine
      // right up until it hits that ceiling, then dead-stops — the one
      // moment an elastic gesture should least feel rigid.
      const damped = PULL_MAX * (1 - Math.exp(-Math.max(0, dy - PULL_DEADZONE) / PULL_RESISTANCE));
      pullYCur = damped;
      setPullY(damped);
      // A short tap the instant the pull crosses the trigger distance —
      // the same "it's armed now" tactile cue iOS gives when a pull-to-
      // refresh is about to fire, rather than only finding out on release.
      // Silently does nothing on iOS Safari (see haptics.js) — the label/
      // icon flip below is what actually carries this there.
      const nowArmed = damped >= PULL_TRIGGER;
      if (nowArmed && !state.armed) haptic();
      if (nowArmed !== state.armed) setPullArmed(nowArmed);
      state.armed = nowArmed;
    };
    const onEnd = () => {
      if (!state.active) return;
      state.active = false;
      // A plain tap: nothing moved, nothing to settle.
      if (!state.dragging) return;
      state.dragging = false;
      // Springs shut immediately either way, rather than holding open at
      // PULL_TRIGGER through the sync itself — that used to mean the
      // spring-close animation and the chevron/text swapping to a spinner
      // + "Syncing…" were both happening at once, two different kinds of
      // motion competing in the same beat, which read as stutter rather
      // than a single clean settle. The header Sync icon already spins
      // for the whole sync regardless of what triggered it (a tap or a
      // pull) — that's the one place "it's syncing" needs to live, so
      // the pull indicator's own job is done the moment you let go.
      // Real spring physics for the close itself, not a canned curve —
      // same feel as the "Ledger in Motion" mockup's pull-to-refresh demo.
      cancelPullSpring();
      cancelPullSpring = springValue(pullYCur, 0, {
        stiffness: 300, damping: 26,
        onUpdate: (v) => { pullYCur = v; setPullY(v); },
      });
      if (state.armed) handleManualSyncRef.current();
      setPullArmed(false);
    };
    const attach = () => {
      if (cleanedUp || el) return;
      el = mainRef.current;
      if (!el) return;
      if (observer) { observer.disconnect(); observer = null; }
      el.addEventListener('touchstart', onStart, { passive:true });
      el.addEventListener('touchmove', onMove, { passive:false });
      el.addEventListener('touchend', onEnd, { passive:true });
      el.addEventListener('touchcancel', onEnd, { passive:true });
    };
    attach();
    if (!el) {
      observer = new MutationObserver(attach);
      observer.observe(document.body, { childList:true, subtree:true });
    }

    return () => {
      cleanedUp = true;
      cancelPullSpring();
      if (observer) observer.disconnect();
      if (el) {
        el.removeEventListener('touchstart', onStart);
        el.removeEventListener('touchmove', onMove);
        el.removeEventListener('touchend', onEnd);
        el.removeEventListener('touchcancel', onEnd);
      }
    };
  }, []);
  // pullY itself is now animated every frame by real spring physics (both
  // while dragging — 1:1 with the finger — and while settling shut, via
  // the spring kicked off in onEnd above), so the padding/indicator below
  // just bind straight to it with no CSS transition of their own. Only the
  // armed/unarmed color swap still gets a short CSS fade — it's a discrete
  // state flip, not something the spring already smooths.
  const pullColorTransition = prefersReducedMotion() ? 'none' : 'color 0.2s ease';

  // Scrolls the main container so a month card sits just below the sticky
  // header. The header's height is measured live (it changes between views,
  // since the month pills are only present in List View), so the card is
  // never left partly hidden behind it.
  const scrollToMonth = (month, smooth=true) => {
    const el = monthRefs.current[month];
    const cont = mainRef.current;
    if (!el || !cont) return;
    const stickyH = stickyRef.current ? stickyRef.current.offsetHeight : 58;
    const top = cont.scrollTop + el.getBoundingClientRect().top - cont.getBoundingClientRect().top - stickyH - 8;
    cont.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
  };

  // Snaps List View to whichever period we're currently in. The delay lets
  // React finish rendering first — switching views changes the sticky
  // header's height, and arriving from another tab has to mount it entirely.
  const snapToActiveMonth = (smooth=true, delay=90) => {
    if (currPeriodIdx < 0) return; // today falls outside this financial year
    const month = PAY_PERIODS[currPeriodIdx].month;
    setTimeout(()=>scrollToMonth(month, smooth), delay);
  };

  const jumpTo=month=>{ setExpanded(month); setTimeout(()=>scrollToMonth(month),80); };

  // After saving, scroll the newly created/updated record into view and give it
  // a brief highlight, so the person can see their entry landed correctly.
  useEffect(()=>{
    if(!focusEntryId || tab!=='months' || (breakdownView!=='list' && breakdownView!=='compact')) return;
    const t = setTimeout(()=>{
      const el = entryRefs.current[focusEntryId];
      const cont = mainRef.current;
      if(el && cont){
        const stickyH = stickyRef.current ? stickyRef.current.offsetHeight : 58;
        const top = cont.scrollTop + el.getBoundingClientRect().top - cont.getBoundingClientRect().top - stickyH - 12;
        cont.scrollTo({ top: Math.max(0, top), behavior:'smooth' });
      }
      setTimeout(()=>setFocusEntryId(null), 2200);
    }, 220);
    return ()=>clearTimeout(t);
  },[focusEntryId, tab, breakdownView]);

  // Same idea, for jumping from CARMS Outstanding straight to the on/off
  // toggles on the Log Overtime edit screen, rather than just opening the
  // form at the top and leaving the person to scroll down themselves.
  useEffect(()=>{
    if(!focusCarmsToggle || tab!=='add') return;
    const t = setTimeout(()=>{
      const el = carmsToggleRef.current;
      const cont = mainRef.current;
      if(el && cont){
        const top = cont.scrollTop + el.getBoundingClientRect().top - cont.getBoundingClientRect().top - 12;
        cont.scrollTo({ top: Math.max(0, top), behavior:'smooth' });
      }
      setTimeout(()=>setFocusCarmsToggle(false), 2200);
    }, 220);
    return ()=>clearTimeout(t);
  },[focusCarmsToggle, tab]);

  // Jumping to a specific period group in CARMS Outstanding from a "CARMS &
  // PSOP pending" panel in Summary — same scroll-then-fade shape as the
  // two effects above.
  useEffect(()=>{
    if(pulsePeriodIdx===null || tab!=='carms') return;
    const t = setTimeout(()=>{
      const el = periodGroupRefs.current[pulsePeriodIdx];
      const cont = mainRef.current;
      if(el && cont){
        const top = cont.scrollTop + el.getBoundingClientRect().top - cont.getBoundingClientRect().top - 12;
        cont.scrollTo({ top: Math.max(0, top), behavior:'smooth' });
      }
      setTimeout(()=>setPulsePeriodIdx(null), 2200);
    }, 220);
    return ()=>clearTimeout(t);
  },[pulsePeriodIdx, tab]);

  // Re-measures the active nav button whenever the tab changes, the
  // window resizes (the nav's own clamp()-based sizing means each
  // button's width already shifts continuously with viewport width), or
  // the nav itself changes size for any other reason (fonts finishing
  // load, the very first layout once it mounts past the auth gate).
  useLayoutEffect(() => {
    if (!navEl) return;
    const place = () => {
      const btn = navBtnRefs.current[tab];
      if (!btn) return;
      const target = { left: btn.offsetLeft, width: btn.offsetWidth };
      const from = navPillRef.current;
      navPillCancelRef.current[0]();
      navPillCancelRef.current[1]();
      // Same spring feel as the segmented-control pill (SegSlider) — start
      // and width spring independently, matching the "Ledger in Motion"
      // mockup's nav-bar demo.
      navPillCancelRef.current[0] = springValue(from.left, target.left, {
        stiffness: 260, damping: 22,
        onUpdate: (v) => { navPillRef.current = { ...navPillRef.current, left: v }; setNavPillRect(r => ({ ...r, left: v })); },
      });
      navPillCancelRef.current[1] = springValue(from.width, target.width, {
        stiffness: 260, damping: 22,
        onUpdate: (v) => { navPillRef.current = { ...navPillRef.current, width: v }; setNavPillRect(r => ({ ...r, width: v })); },
      });
    };
    place();
    window.addEventListener('resize', place);
    const ro = new ResizeObserver(place);
    ro.observe(navEl);
    return () => { window.removeEventListener('resize', place); ro.disconnect(); navPillCancelRef.current[0](); navPillCancelRef.current[1](); };
  }, [navEl, tab, isWide]);

  // ── display helpers ────────────────────────────────────────────────────────


  // ── styles ─────────────────────────────────────────────────────────────────
  const S={
    wrap: {display:'flex',flexDirection:'column',height:'100dvh',maxWidth:'none',margin:'0 auto',background:'var(--page-bg)',fontFamily:'var(--app-font)',color:'var(--ink)',position:'relative',boxShadow:'0 0 60px rgba(0,0,0,0.14)',overflow:'hidden'},
    hdr:  {background:'var(--surface)',paddingTop:'calc(13px + env(safe-area-inset-top))',paddingRight:'18px',paddingBottom:'13px',paddingLeft:'18px',borderBottom:'1px solid var(--border)',display:'flex',alignItems:'center',justifyContent:'space-between',flexShrink:0,zIndex:10},
    main: {flex:1,overflowY:'auto',overflowX:'hidden',overscrollBehaviorY:'contain',minWidth:0,scrollbarWidth:prefersCoarsePointer()?'none':'thin',msOverflowStyle:'none'},
    nav:  {background:'rgba(var(--surface-rgb),0.72)',backdropFilter:'blur(20px) saturate(1.5)',WebkitBackdropFilter:'blur(20px) saturate(1.5)',borderTop:'1px solid var(--border-2)',position:'absolute',bottom:0,width:'100%',paddingTop:'7px',paddingRight:'4px',paddingBottom:'calc(12px + env(safe-area-inset-bottom))',paddingLeft:'4px',display:'flex',justifyContent:'space-between',alignItems:'center',zIndex:20},
    nBtn: (a,add)=>({flex:1,display:'flex',flexDirection:'column',alignItems:'center',gap:'3px',padding:add?'9px 4px':'6px 4px',background:'transparent',color:add?'#10b981':a?BRASS:'var(--quiet)',borderRadius:add?'13px':'8px',border:'none',cursor:'pointer',transition:'all 0.18s',fontFamily:'inherit',boxShadow:'none'}),
    nLbl: {fontSize:'8px',fontWeight:900,textTransform:'uppercase',letterSpacing:'0.5px',whiteSpace:'nowrap'},
    card: {background:'var(--surface)',borderRadius:'18px',padding:'18px',boxShadow:'0 1px 6px rgba(0,0,0,0.05)',border:'1px solid var(--border-2)',marginBottom:'10px'},
    dark: {background:'var(--navy)',borderRadius:'18px',padding:'19px',boxShadow:'0 8px 28px rgba(15,39,68,0.28)',marginBottom:'10px',position:'relative',overflow:'hidden'},
    lbl:  {display:'block',fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'7px'},
    inp:  {width:'100%',background:'var(--surface-2)',border:'none',padding:'12px 15px',borderRadius:'12px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',boxSizing:'border-box',color:'var(--ink)'},
    ta:   {width:'100%',background:'var(--surface-2)',border:'none',padding:'12px 15px',borderRadius:'12px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',resize:'none',boxSizing:'border-box',color:'var(--ink)'},
    sel:  {width:'100%',background:'var(--surface-2)',border:'1px solid var(--border)',padding:'12px 15px',borderRadius:'12px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',boxSizing:'border-box',color:'var(--ink)',appearance:'none'},
  };

  // ── More.. tab, desktop only: an opened settings card becomes a
  // centred, scrollable popup instead of expanding inline and pushing
  // its 2-column grid row-mate taller. Mobile keeps the original inline
  // accordion untouched — this only takes effect when isOpen && isWide.
  // zIndex 56/55 (card/backdrop) is deliberately BELOW 60 — several of
  // these cards open their own follow-on modal (Financial Reports &
  // Export's PDF/Spreadsheet chooser, Account & Data Management's
  // Restore confirm), and those already use zIndex:60. Sitting above
  // them here would bury an unclickable modal behind this one.
  // Rendered as a genuinely separate element from the collapsed grid
  // card (never the same DOM node transformed in place) — the grid
  // card underneath stays permanently in normal flow, so opening,
  // closing, or switching between cards never reflows or moves any of
  // the others. position:'absolute' (not 'fixed') so it centres on the
  // sidebar-excluded content wrapper (see its position:'relative'
  // above) instead of the full browser viewport, and is unaffected by
  // <main>'s own internal scroll.
  const modalBoxStyle = (base) => ({...base, position:'absolute', top:'50%', left:'50%', transform:'translate(-50%, -50%)', width:'min(640px, 90vw)', maxHeight:'80vh', overflowY:'auto', overscrollBehavior:'contain', zIndex:56, boxShadow:'0 24px 64px rgba(0,0,0,0.35)', cursor:'default'});

  // Full financial year Overtime & PA totals — same card that used to live on
  // Home, now shown at the end of both Summary views instead, since it's a
  // whole-year figure and belongs alongside the rest of the year's detail
  // rather than competing with Home's day-to-day figures.
  // The tax-year totals, as a quiet strip in the theme's own colours (it
  // used to be a bright blue card that ignored the theme).
  const renderFYTotalsCard = () => (
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px',flexWrap:'wrap',background:'var(--surface-2)',border:'1px dashed var(--border)',borderRadius:'14px',padding:'11px 14px',marginTop:'10px'}}>
      <span style={{fontSize:'11px',fontWeight:800,color:'var(--muted)'}}>Overtime &amp; PA · tax year {CURRENT_FY_YEAR}/{(CURRENT_FY_YEAR+1).toString().slice(-2)}</span>
      <span style={{fontSize:'11.5px',fontWeight:700,color:'var(--muted)'}}>
        <span style={{fontFamily:MONO,color:'var(--ink)'}}>{fmtGBP(totals.totalGross)}</span> gross · <span style={{fontFamily:MONO,color:'#059669'}}>{fmtGBP(totals.totalNet)}</span> net · <span style={{fontFamily:MONO,color:'var(--ink)'}}>{fmtHrs(totals.totalHrs)}</span>
      </span>
    </div>
  );

  // Payslip data for an arbitrary date range. Reuses the same tax/NI approach
  // already used for the Log Overtime live preview: this range's gross is
  // treated as a slice stacked on top of everything else logged this tax
  // year (for cumulative income tax banding) and on top of the rest of its
  // containing pay period (for NI, which resets each period). Whole-period
  // exports are exact since they match how totals.periodBreakdown is built;
  // custom ranges spanning multiple periods are a reasonable estimate.
  const computePayslipData = (start, end) => {
    // If the requested range reaches back before the tax year containing its
    // end date, everything shown is clipped to that tax year only — keeping
    // hours, PA counts, and gross/tax all describing the same scope, and
    // keeping gross consistent with combinedGrossYTD below (which is itself
    // scoped to the current tax year). clippedFrom is exposed so the PDF can
    // show an honest note when this happens.
    // Reaches no further back than the start of the pay year (= tax year)
    // containing the range's end, keeping hours, PA counts and money all
    // describing the same year. clippedFrom lets the PDF say so.
    const fyForRange = getFYStartYearFor(end);
    const taxYearStartForRange = generateFYPeriods(fyForRange)[0].start;
    const clipped = start < taxYearStartForRange;
    const effectiveStart = clipped ? taxYearStartForRange : start;
    const inRange = d => d>=effectiveStart && d<=end;
    const rangeEntries = entries.filter(e=>inRange(e.date)).sort((a,b)=>a.date.localeCompare(b.date));
    let hrs=0, toilBanked=0;
    const rateHrs = { hours133:0, hours150:0, hours200:0 };
    const rateAmt = { hours133:0, hours150:0, hours200:0 };
    const paCounts = { PA1:0, PA2:0, PA3:0 };
    // Hours worked stay period-local — a factual record of the shift
    // regardless of when its money is claimed.
    rangeEntries.forEach(e=>{
      const c = calcEntry(e);
      hrs += c.h1+c.h2+c.h3;
    });
    // Money, and what's taken off it, come from the same pay-month shares
    // the app and the spreadsheet use: every claim dated in the range,
    // valued at its share of its pay month's take-home.
    let ot=0, pa=0, net=0, tax=0, ni=0, sl=0, lastBand=null;
    payYearFor(fyForRange).forEach(pb=>partNets(pb).forEach(sh=>{
      if (!inRange(sh.part.date)) return;
      if (sh.part.kind==='ot') {
        const c = calcEntry(sh.part.entry);
        ot += sh.part.amount; toilBanked += c.toilBanked;
        // The paid hours and pay behind each claim, so the table on the
        // PDF adds up to its own Gross (TOIL hours aren't paid, and each
        // shift is paid at the rate for its own date).
        rateHrs.hours133 += c.payH1; rateHrs.hours150 += c.payH2; rateHrs.hours200 += c.payH3;
        rateAmt.hours133 += c.ot1;   rateAmt.hours150 += c.ot2;   rateAmt.hours200 += c.ot3;
      }
      else { pa += sh.part.amount; paCounts[sh.part.entry.paRate] = (paCounts[sh.part.entry.paRate]||0)+1; }
      net += sh.net; tax += sh.tax; ni += sh.ni; sl += sh.sl||0; if (sh.bandName) lastBand = sh.bandName;
    }));
    // Shifts taken wholly as TOIL have no pay to claim, but their TOIL is
    // still banked when the overtime is claimed.
    entries.forEach(e=>{
      const c = calcEntry(e);
      if (c.ot<=0 && c.toilBanked>0 && isOtSubmitted(e) && inRange(effectiveOtDate(e))) toilBanked += c.toilBanked;
    });
    const gross = ot + pa;

    // Pension — pensionable pay is basic salary + London Weighting only,
    // paid a twelfth each payday. Shown on the PDF for the paydays whose
    // pay month falls in the range.
    const monthsInRange = payYearFor(fyForRange).filter(pb=>pb.end>=effectiveStart && pb.start<=end);
    const pensionablePayForRange = monthsInRange.reduce((s,pb)=>s+pb.pensionablePayThisPeriod,0);
    const pensionForRange = monthsInRange.reduce((s,pb)=>s+pb.periodPension,0);
    const pensionRate = monthsInRange.length ? monthsInRange[monthsInRange.length-1].pensionRate : 0;
    const r = getRates(settings.rank, settings.service, end);
    const result = { net, tax, ni, sl, bandName:lastBand, rate: gross>0 ? (1-net/gross)*100 : 0 };

    return { rangeEntries, ot, pa, hrs, toilBanked, rateHrs, rateAmt, paCounts, gross,
      net:result.net, tax:result.tax, ni:result.ni, sl:result.sl, bandName:result.bandName, rate:result.rate, rates:r,
      pensionForRange, pensionRate, pensionablePayForRange,
      clippedFrom: clipped ? effectiveStart : null };
  };

  const handleGenerateExport = () => {
    if (payslipMode==='financialYear') {
      if (payslipFYYear==null) return;
      const yPeriods = generateFYPeriods(payslipFYYear);
      const start = yPeriods[0].start, end = yPeriods[11].end;
      if (exportFormat==='csv') { handleExportSpreadsheet(start, end, sanitiseNotes); setPayslipModalOpen(false); return; }
      // PDF: the pay statement — every payday of the tax year with salary,
      // allowances, overtime, PA and deductions, for an accountant.
      const yl = `${payslipFYYear}/${(payslipFYYear+1).toString().slice(-2)}`;
      setStatement({ months: payYearFor(payslipFYYear), yearLabel: yl, rangeLabel: `Tax year 6 April ${payslipFYYear} to 5 April ${payslipFYYear+1} · paydays April ${payslipFYYear} to March ${payslipFYYear+1}` });
      setPayslipModalOpen(false);
      return;
    }
    // A single pay month as PDF gets the same statement, for that payday.
    if (payslipMode==='period' && payslipPeriodIdx!=null && exportFormat!=='csv') {
      const p = PAY_PERIODS[payslipPeriodIdx];
      const fy = getFYStartYearFor(p.end);
      const pb = payYearFor(fy).find(m=>m.month===p.month);
      if (pb) {
        setStatement({ months: [pb], yearLabel: `${fy}/${(fy+1).toString().slice(-2)}`, rangeLabel: `Paid ${new Date(pb.payDate+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'})} · shifts ${fmtD(p.start)} – ${fmtD(p.end)}` });
        setPayslipModalOpen(false);
        return;
      }
    }
    let start, end, label;
    if (payslipMode==='period' && payslipPeriodIdx!=null) {
      const p = PAY_PERIODS[payslipPeriodIdx];
      start = p.start; end = p.end; label = p.month;
    } else if (payslipMode==='custom' && payslipStart && payslipEnd && payslipEnd>=payslipStart) {
      start = payslipStart; end = payslipEnd; label = `${fmtD(start)} – ${fmtD(end)}`;
    } else return;
    if (exportFormat==='csv') { handleExportSpreadsheet(start, end, sanitiseNotes); setPayslipModalOpen(false); return; }
    setPayslipPreview({ start, end, label, data: computePayslipData(start, end) });
    setPayslipModalOpen(false);
  };

  // Archived-year data — grouped by pay period, individual entries included.
  // Deliberately no tax/NI estimate: that math leans on the CURRENT year's
  // cumulative gross and period breakdown, which isn't the right context for
  // a past year — rather than produce a number that looks precise but isn't,
  // this sticks to what can be stated correctly regardless of year (gross
  // figures, hours, shift counts).
  // A past pay year, month by month, from the same payslips as everything
  // else: each claim in the month it was paid, with its share of that
  // month's take-home. Shifts with nothing claimed show at £0 in the month
  // they were worked. Hours and shifts are counted once each, even when a
  // shift's overtime and PA were paid in different months.
  const computeArchivedYear = (year) => {
    const yPeriods = generateFYPeriods(year);
    const months = payYearFor(year);
    const seen = new Set();
    let totalHrs = 0, totalToilBanked = 0;
    const periods = months.map((pb,i)=>{
      const p = yPeriods[i];
      const rowsBy = new Map();
      partNets(pb).forEach(sh=>{
        const e = sh.part.entry;
        const r = rowsBy.get(e.id) || { id:e.id, date:e.date, reason:e.reason, gross:0, net:0 };
        r.gross += sh.part.amount; r.net += sh.net;
        rowsBy.set(e.id, r);
      });
      entries.filter(e=>e.date>=p.start && e.date<=p.end && !claimedParts(e, settings).length)
        .forEach(e=>{ if (!rowsBy.has(e.id)) rowsBy.set(e.id, { id:e.id, date:e.date, reason:e.reason, gross:0, net:0 }); });
      const rows = [...rowsBy.values()].sort((a,b)=>a.date.localeCompare(b.date));
      rows.forEach(r=>{
        if (seen.has(r.id)) return;
        // Expired TOIL paid as overtime has a row of its own but isn't a shift.
        const e = entries.find(x=>x.id===r.id);
        if (!e) return;
        seen.add(r.id);
        const c = calcEntry(e);
        totalHrs += c.h1+c.h2+c.h3;
      });
      return { ...p, entries: rows, gross: pb.combinedGross, net: pb.combinedNet };
    }).filter(p=>p.entries.length>0);
    entries.forEach(e=>{
      const c = calcEntry(e);
      if (c.toilBanked>0 && isOtSubmitted(e)) { const d = effectiveOtDate(e); if (d>=yPeriods[0].start && d<=yPeriods[11].end) totalToilBanked += c.toilBanked; }
    });
    const totalGross = periods.reduce((s,p)=>s+p.gross,0), totalNet = periods.reduce((s,p)=>s+p.net,0);
    return { year, start: yPeriods[0].start, end: yPeriods[11].end, totalShifts: seen.size, totalGross, totalNet, totalHrs, totalToilBanked, periods };
  };

  // ── auth gate ──────────────────────────────────────────────────────────────
  // Placed after every hook above has already run (React's rules of hooks
  // require that), so it's safe to branch the actual render here. An active
  // session is required to reach the app below. If Supabase itself is
  // unreachable or misconfigured (supabase is null), this still falls back
  // to rendering the app rather than a dead end — see the client setup above.
  if (authLoading) {
    // Same wordmark/icon treatment as the real header below, so the very
    // first thing anyone sees on a cold load already looks like this app
    // rather than a generic "Loading…" placeholder — .fi eases it in
    // instead of it just cutting straight in over whatever was there before.
    return (
      <div className="fi" style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:'18px',height:'100dvh',background:'var(--surface-2)',fontFamily:'var(--app-font)'}}>
        <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:'10px'}}>
          <ClockCashIcon width={40} height={27}/>
          <span style={{fontSize:'17px',fontWeight:900,background:'var(--title-grad)',WebkitBackgroundClip:'text',WebkitTextFillColor:'transparent',letterSpacing:'-0.3px'}}>Overtime &amp; Shift Tracker</span>
        </div>
        <div className="tab-spinner"/>
      </div>
    );
  }
  if (supabase && passwordRecoveryMode) {
    return (
      <AuthScreens
        key="recovery"
        supabase={supabase}
        addToast={addToast}
        toasts={toasts}
        dismissToast={dismissToast}
        onUnlocked={handleUnlocked}
        startInPasswordRecovery={true}
        onRecoveryComplete={()=>setPasswordRecoveryMode(false)}
        isWide={isWide}
      />
    );
  }
  if (supabase && (!session || !dataKey)) {
    return <AuthScreens key="normal" supabase={supabase} addToast={addToast} toasts={toasts} dismissToast={dismissToast} onUnlocked={handleUnlocked} isWide={isWide} />;
  }

  return (
    <div style={isWide ? {...S.wrap, maxWidth:'1180px', margin:'0 auto 0 calc(clamp(230px, calc(100vw - 870px), 250px) + env(safe-area-inset-left, 0px))', paddingRight:'env(safe-area-inset-right, 0px)'} : tabletP ? {...S.wrap, maxWidth:'820px'} : S.wrap}>
      <style>{`
        *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
        /* Hiding the scrollbar app-wide is right for the touch/mobile
           shell this app mostly lives in (iOS/Android already auto-hide
           theirs), but this rule used to apply unconditionally — including
           to mouse/trackpad desktop sessions on Windows and Mac, where a
           visible, draggable scrollbar is still the expected affordance
           for the sidebar, Settings, and Summary panels. Scoping it to
           coarse-pointer/no-hover devices lets desktop keep its native
           (already thin, already auto-hiding) scrollbar instead. */
        @media (hover:none), (pointer:coarse){
          ::-webkit-scrollbar{display:none}
        }
        /* Chromium already dark-themes the OS-default scrollbar for free
           via the color-scheme meta tag in index.html, so restoring native
           scrollbars above was never actually broken in dark mode — this
           is pure polish, not a fix. A thin brass-tinted thumb matching
           the rest of the navy/brass system reads more deliberate than
           leaning on the browser's generic (if theme-aware) default.
           Desktop/mouse only — the coarse-pointer query above already owns
           touch devices, and Firefox's scrollbar-color property degrades
           harmlessly to its own default where unsupported. */
        @media (hover:hover) and (pointer:fine){
          ::-webkit-scrollbar{width:10px;height:10px}
          ::-webkit-scrollbar-track{background:transparent}
          ::-webkit-scrollbar-thumb{background:rgba(184,130,63,0.35);border-radius:20px;border:2px solid transparent;background-clip:padding-box}
          ::-webkit-scrollbar-thumb:hover{background:rgba(184,130,63,0.55);background-clip:padding-box}
          *{scrollbar-width:thin;scrollbar-color:rgba(184,130,63,0.35) transparent}
        }
        @keyframes fi{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
        /* ── directional tab entrance — same fade, sliding in from whichever
             side of the nav order the tab you left sits on, instead of
             always rising from below like .fi. See tabAnimClass above.
             The keyframe stops are src/lib/spring.js's own integrator
             (stiffness 1100, damping 66 — critically damped, so the slide
             decelerates into place with no bounce, unlike the deliberate
             overshoot alert-pop/modal-pop use elsewhere: a dialog popping
             into existence reads as a physical object arriving, but a
             content panel sliding across shouldn't wobble once it gets
             there) sampled at 16 even steps and baked into real @keyframes,
             the same technique alertPop/modalPop use above. ── */
        @keyframes fiRight{
          0%{opacity:0;transform:translateX(16px)}6.3%{opacity:0.304;transform:translateX(14.027px)}12.5%{opacity:0.539;transform:translateX(10.79px)}18.8%{opacity:0.714;transform:translateX(7.774px)}25%{opacity:0.838;transform:translateX(5.653px)}31.3%{opacity:0.919;transform:translateX(3.837px)}37.5%{opacity:0.968;transform:translateX(2.56px)}43.8%{opacity:0.991;transform:translateX(1.688px)}50%{opacity:0.999;transform:translateX(1.106px)}56.3%{opacity:1;transform:translateX(0.718px)}62.5%{opacity:1;transform:translateX(0.466px)}68.8%{opacity:1;transform:translateX(0.301px)}75%{opacity:1;transform:translateX(0.205px)}81.3%{opacity:1;transform:translateX(0.131px)}87.5%{opacity:1;transform:translateX(0.085px)}93.8%{opacity:1;transform:translateX(0.054px)}100%{opacity:1;transform:translateX(0)}
        }
        @keyframes fiLeft{
          0%{opacity:0;transform:translateX(-16px)}6.3%{opacity:0.304;transform:translateX(-14.027px)}12.5%{opacity:0.539;transform:translateX(-10.79px)}18.8%{opacity:0.714;transform:translateX(-7.774px)}25%{opacity:0.838;transform:translateX(-5.653px)}31.3%{opacity:0.919;transform:translateX(-3.837px)}37.5%{opacity:0.968;transform:translateX(-2.56px)}43.8%{opacity:0.991;transform:translateX(-1.688px)}50%{opacity:0.999;transform:translateX(-1.106px)}56.3%{opacity:1;transform:translateX(-0.718px)}62.5%{opacity:1;transform:translateX(-0.466px)}68.8%{opacity:1;transform:translateX(-0.301px)}75%{opacity:1;transform:translateX(-0.205px)}81.3%{opacity:1;transform:translateX(-0.131px)}87.5%{opacity:1;transform:translateX(-0.085px)}93.8%{opacity:1;transform:translateX(-0.054px)}100%{opacity:1;transform:translateX(0)}
        }
        .fi-right{animation:fiRight calc(0.262s*var(--tx-k)) linear}
        /* ── page transitions (see setTab) ─────────────────────────────────
             --tx-k scales every duration (1; handy for slowing them down
             when tuning). The page itself is its own view-transition layer;
             header, bottom nav and sidebar get their own names so they sit
             still above it (later in the DOM paints on top) instead of
             cross-fading with the rest of the root. */
        :root{--tx-k:1}
        html[data-tx] .tx-page{view-transition-name:tx-page}
        html[data-tx] .tx-header{view-transition-name:tx-header}
        html[data-tx] .tx-nav{view-transition-name:tx-nav}
        html[data-tx] .tx-side{view-transition-name:tx-side}
        html[data-tx]::view-transition-old(root),html[data-tx]::view-transition-new(root),
        html[data-tx]::view-transition-old(tx-header),html[data-tx]::view-transition-new(tx-header),
        html[data-tx]::view-transition-old(tx-nav),html[data-tx]::view-transition-new(tx-nav),
        html[data-tx]::view-transition-old(tx-side),html[data-tx]::view-transition-new(tx-side){animation:none}
        html[data-tx]::view-transition-old(root),html[data-tx]::view-transition-old(tx-header),
        html[data-tx]::view-transition-old(tx-nav),html[data-tx]::view-transition-old(tx-side){opacity:0}
        html[data-tx]::view-transition-group(tx-page){animation:none}
        html[data-tx]::view-transition-image-pair(tx-page){isolation:auto}
        /* Glide: the old page drifts out one way as the new one glides in
           from the other, following the nav order. */
        @keyframes txGlideOutF{to{opacity:0;transform:translateX(-36px)}}
        @keyframes txGlideOutB{to{opacity:0;transform:translateX(36px)}}
        @keyframes txGlideInF{from{opacity:0;transform:translateX(48px)}}
        @keyframes txGlideInB{from{opacity:0;transform:translateX(-48px)}}
        html[data-tx=glide]::view-transition-old(tx-page){animation:txGlideOutF calc(180ms*var(--tx-k)) cubic-bezier(.4,0,1,1) both}
        html[data-tx=glide]::view-transition-new(tx-page){animation:txGlideInF calc(380ms*var(--tx-k)) cubic-bezier(.16,1,.3,1) calc(70ms*var(--tx-k)) both}
        html[data-tx=glide][data-tx-dir=back]::view-transition-old(tx-page){animation-name:txGlideOutB}
        html[data-tx=glide][data-tx-dir=back]::view-transition-new(tx-page){animation-name:txGlideInB}
        /* Swipe: both pages move together, full width, like flicking
           between screens in a native app. */
        @keyframes txSwipeOutF{to{transform:translateX(-100%)}}
        @keyframes txSwipeOutB{to{transform:translateX(100%)}}
        @keyframes txSwipeInF{from{transform:translateX(100%)}}
        @keyframes txSwipeInB{from{transform:translateX(-100%)}}
        html[data-tx=swipe]::view-transition-old(tx-page){animation:txSwipeOutF calc(420ms*var(--tx-k)) cubic-bezier(.32,.72,0,1) both}
        html[data-tx=swipe]::view-transition-new(tx-page){animation:txSwipeInF calc(420ms*var(--tx-k)) cubic-bezier(.32,.72,0,1) both}
        html[data-tx=swipe][data-tx-dir=back]::view-transition-old(tx-page){animation-name:txSwipeOutB}
        html[data-tx=swipe][data-tx-dir=back]::view-transition-new(tx-page){animation-name:txSwipeInB}
        .fi-left{animation:fiLeft calc(0.262s*var(--tx-k)) linear}
        @keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
        @keyframes su{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
        /* No transform here (there used to be a scale(1.012) pulse) — this
           class wraps the Rank and Pay Point <select> elements directly in
           TabSettings, and a continuously-animating transform on a native
           <select>'s ancestor makes the browser force-close its open native
           dropdown mid-interaction, since it can't keep the OS popup
           anchored to a moving/rescaling target. That read as "picking a
           rank kicks you back out and closes Pay Point" — the box wasn't
           actually closing anything, the browser was defensively dismissing
           its own popup every ~0.4s while the animation ran. Opacity and
           box-shadow don't reposition anything, so the pulse still reads as
           urgent without fighting the native control it's wrapped around. */
        @keyframes urgentPulse{0%,100%{opacity:1;box-shadow:0 0 0 0 rgba(220,38,38,0)}25%,75%{opacity:0.78;box-shadow:0 0 0 9px rgba(220,38,38,0.38)}50%{opacity:1;box-shadow:0 0 0 0 rgba(220,38,38,0)}}
        @keyframes backupPulse{0%,100%{box-shadow:0 0 0 0 rgba(37,99,235,0)}30%{box-shadow:0 0 0 8px rgba(37,99,235,0.35)}50%{box-shadow:0 0 0 0 rgba(37,99,235,0)}70%{box-shadow:0 0 0 8px rgba(37,99,235,0.35)}}
        /* Idle-state nudge for the brass Save/Update shift button (see
           TabLogOvertime.jsx and the mobile floating button below) — same
           double-pulse ring shape as backupPulse, just brass instead of
           blue, and layered on top of the button's own static elevation
           shadow (kept constant across all four keyframe steps) rather
           than replacing it, so the ring never reads as the button's drop
           shadow flickering. Stops the instant justSaved flips true —
           .save-pulse's own one-shot green ring takes over from there. */
        /* --save-bg lets a theme whose accent matches the save bar itself
           (Corporate and Energy are black on black) give the button, and
           so its glow, a colour that stands out; otherwise it's the accent. */
        @keyframes savePulseIdle{
          0%,100%{box-shadow:0 3px 14px color-mix(in srgb, var(--save-bg, ${BRASS}) 40%, transparent),0 0 0 0 color-mix(in srgb, var(--save-bg, ${BRASS}) 0%, transparent)}
          30%{box-shadow:0 3px 14px color-mix(in srgb, var(--save-bg, ${BRASS}) 40%, transparent),0 0 0 10px color-mix(in srgb, var(--save-bg, ${BRASS}) 35%, transparent)}
          50%{box-shadow:0 3px 14px color-mix(in srgb, var(--save-bg, ${BRASS}) 40%, transparent),0 0 0 0 color-mix(in srgb, var(--save-bg, ${BRASS}) 0%, transparent)}
          70%{box-shadow:0 3px 14px color-mix(in srgb, var(--save-bg, ${BRASS}) 40%, transparent),0 0 0 10px color-mix(in srgb, var(--save-bg, ${BRASS}) 35%, transparent)}
        }
        @keyframes subtlePulse{0%{opacity:0.5}20%{opacity:1}40%{opacity:0.5}60%{opacity:1}80%,100%{opacity:0.5}}
        @keyframes entryFlash{0%{box-shadow:0 0 0 0 rgba(37,99,235,0.45)}60%{box-shadow:0 0 0 10px rgba(37,99,235,0)}100%{box-shadow:0 0 0 0 rgba(37,99,235,0)}}
        .entry-flash{animation:entryFlash 1.4s ease-out 2}
        @keyframes carmsPulse{
          0%{box-shadow:0 0 0 0 rgba(37,99,235,0.6); transform:scale(1);}
          20%{box-shadow:0 0 0 16px rgba(37,99,235,0); transform:scale(1.02);}
          40%{box-shadow:0 0 0 0 rgba(37,99,235,0.6); transform:scale(1);}
          60%{box-shadow:0 0 0 16px rgba(37,99,235,0); transform:scale(1.02);}
          100%{box-shadow:0 0 0 0 rgba(37,99,235,0); transform:scale(1);}
        }
        /* Blue, not brass — the Save/Update shift button right below this
           box is brass and pulses continuously (save-pulse-idle), so this
           jump-to highlight staying blue keeps the two visually distinct
           rather than both reading as "the same brass thing pulsing" at
           once. 2 iterations (same shorthand as entry-flash's own "2")
           rather than lengthening a single run — each run is already its
           own two-pulse beat (0%→40%, 40%→80% via the 20/60 steps above),
           so this reads as a couple of clearly separated pulses instead of
           one long one. */
        .carms-pulse{animation:carmsPulse 1.6s ease-out 2;}
        /* ── unsubmitted claim buttons on Log Overtime step 4 ("Submit
             overtime" / "Submit PA…"): a soft red ring that keeps pulsing
             while the claim is still outstanding, so the button is easy to
             find. Arriving from Awaits Submission swaps in a bolder, quicker
             beat (ring + slight grow) for a few pulses, then it settles back
             to the soft one. ── */
        @keyframes submitPulse{0%{box-shadow:0 0 0 0 rgba(220,38,38,0.45)}70%{box-shadow:0 0 0 8px rgba(220,38,38,0)}100%{box-shadow:0 0 0 0 rgba(220,38,38,0)}}
        @keyframes submitPulseStrong{0%{box-shadow:0 0 0 0 rgba(220,38,38,0.6);transform:scale(1)}35%{transform:scale(1.06)}70%{box-shadow:0 0 0 12px rgba(220,38,38,0);transform:scale(1)}100%{box-shadow:0 0 0 0 rgba(220,38,38,0);transform:scale(1)}}
        .submit-pulse{animation:submitPulse 2s ease-out infinite;}
        .submit-pulse-strong{animation:submitPulseStrong 0.95s ease-out infinite;}
        @keyframes navAddPulse{0%,100%{opacity:1}50%{opacity:0.45}}
        .nav-add-pulse{animation:navAddPulse 1.8s ease-in-out infinite;}
        /* ── sliding nav pill (bottom mobile nav) — position/width are set
             inline per-render (measured against the real button layout,
             which itself is fluid via the clamp() rules below), only the
             easing lives here. ── */
        .nav-pill{position:absolute;top:5px;bottom:5px;border-radius:12px;background:var(--tint-brass);pointer-events:none;z-index:0}
        .nav-ico{transition:transform 0.35s cubic-bezier(.34,1.56,.64,1)}
        .nav-ico.active{transform:scale(1.15)}
        @keyframes claimIn{from{opacity:0;transform:translateX(-10px)}to{opacity:1;transform:translateX(0)}}
        .claim-in{animation:claimIn 0.4s cubic-bezier(.34,1.2,.64,1) both}
        @keyframes saveRingPulse{from{box-shadow:0 4px 20px rgba(220,38,38,0.5),0 0 0 0 rgba(5,150,105,0.55)}to{box-shadow:0 4px 20px rgba(220,38,38,0.5),0 0 0 22px rgba(5,150,105,0)}}
        .save-pulse{animation:saveRingPulse 0.65s ease-out}
        @keyframes badgePop{0%{transform:scale(0)}60%{transform:scale(1.25)}100%{transform:scale(1)}}
        .badge-pop{animation:badgePop 0.4s cubic-bezier(.34,1.56,.64,1)}
        /* ── tap feedback for div-based rows ─────────────────────────────
             button:active (below) already gives real <button>s a press
             state, but most of the app's busiest tap targets — Dashboard's
             statement rows, CARMS claim rows, Settings' accordion headers —
             are <div onClick> instead, which that rule never reaches. This
             is the same press feedback for those. ── */
        .tap-row{transition:transform 0.12s ease, opacity 0.12s ease, filter 0.15s ease}
        .tap-row:active{transform:scale(0.975);opacity:0.7}
        /* ── hover feedback, desktop only ─────────────────────────────────
             Every clickable surface got tap feedback for touch a while
             back; this is the mouse equivalent, which the app never had
             at all — a real gap given how much of it (the sidebar, the
             two-column dashboard, every popover) only exists on desktop.
             hover:hover excludes touch devices, so a tap never leaves a
             phone's row looking artificially "stuck" hovered. A brightness
             filter (rather than a fixed background colour) works the same
             way regardless of what's underneath — a plain row, a tinted
             card, a solid-colour button — without needing its own tuned
             value for every different context. ── */
        @media (hover:hover){
          .tap-row:hover{filter:brightness(0.96)}
          /* :not(:active) so a click-and-hold doesn't fight tap-row:active's
             own press-down scale above — that one should always win. */
          .tap-row:hover:not(:active){transform:translateY(-1px)}
          button:not(:disabled):hover{filter:brightness(0.94)}
          /* Sidebar nav items sit on the translucent vibrancy material
             below rather than a plain surface, where the generic
             brightness-filter hover (above) reads muddy against something
             already semi-transparent — a soft highlight wash matches how
             the active state already works here (a tinted background, not
             a brightness shift) instead of fighting it. :not(:disabled)'s
             filter is overridden back to none for the same reason. Setting
             a custom property rather than the background property directly
             — same reason as .toast-bar's --toast-dur above: the button's
             own inline style always wins a direct fight over background, so
             it reads through this var() instead of setting the property
             itself, leaving the var free for this rule to set. */
          button.sidebar-nav-btn:hover{filter:none;--sidebar-hover-bg:rgba(255,255,255,0.06)}
        }
        /* ── native-style tooltip (Tooltip.jsx) — icon-only buttons (edit/
             delete on a list entry) get a dark, arrowed label instead of
             relying on the aria-label alone, which sighted mouse users
             never see. Pure CSS: the show-delay lives on the :hover rule's
             transition-delay rather than a JS timer, so it appears only
             after a deliberate pause (matching real macOS tooltip timing)
             but disappears immediately the moment the pointer leaves —
             :hover stops matching, and the base rule's fast, undelayed
             transition takes back over. hover:hover keeps this desktop-
             only, same as every other hover treatment above. ── */
        .tt-wrap{position:relative;display:inline-flex;}
        .tt{position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);background:#1c1c1e;color:#fff;font-size:11px;font-weight:700;padding:5px 9px;border-radius:7px;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity 0.12s ease;box-shadow:0 6px 16px rgba(0,0,0,0.3);z-index:60;}
        .tt::after{content:'';position:absolute;top:100%;left:50%;transform:translateX(-50%);border:5px solid transparent;border-top-color:#1c1c1e;}
        @media (hover:hover){
          .tt-wrap:hover .tt{opacity:1;transition-delay:0.5s;}
        }
        /* ── toast enter/exit — ToastStack mirrors the toasts array into
             local state so a dismissed toast plays this leave transition
             before it's actually dropped, instead of vanishing the instant
             its id falls out of the array. ── */
        /* toasts sit near the top of the screen, so they now drop in from
           above with a soft overshoot (like an iOS notification banner
           landing) instead of rising up from below into that position —
           own keyframe rather than reusing .fi's su, since su's direction
           is shared by unrelated fades all over the app. */
        @keyframes toastIn{from{opacity:0;transform:translateY(-22px) scale(0.96)}60%{transform:translateY(3px) scale(1.005)}to{opacity:1;transform:translateY(0) scale(1)}}
        .toast-enter{animation:toastIn 0.42s cubic-bezier(.32,1.1,.4,1)}
        @keyframes toastUp{from{opacity:0;transform:translateY(26px) scale(0.96)}60%{transform:translateY(-3px)}to{opacity:1;transform:none}}
        .toast-up{animation:toastUp 0.42s cubic-bezier(.32,1.1,.4,1)}
        @keyframes updPulse{0%,100%{box-shadow:0 0 0 0 rgba(184,130,63,0.55)}50%{box-shadow:0 0 0 8px rgba(184,130,63,0)}}
        .upd-pulse{animation:updPulse 2.2s ease-in-out infinite}
        @keyframes toastOut{to{opacity:0;transform:translateY(-14px) scale(0.97)}}
        .toast-leave{animation:toastOut 0.24s ease forwards}
        /* ── actionable-toast countdown — ToastStack draws this only under
             a toast that has an action button (Undo, Reload…), timed via
             the --toast-dur custom property to the same duration that
             toast's own auto-dismiss timeout uses, so the bar actually
             finishing lines up with the toast actually leaving instead of
             a plain fixed wait with zero indication of how much is left.
             Read through a custom property rather than setting
             animation-duration directly inline — an inline style always
             beats a stylesheet rule regardless of specificity, which would
             otherwise defeat the prefers-reduced-motion override below. ── */
        @keyframes toastShrink{from{transform:scaleX(1)}to{transform:scaleX(0)}}
        .toast-bar{animation-name:toastShrink;animation-timing-function:linear;animation-fill-mode:forwards;animation-duration:var(--toast-dur,3.5s)}
        /* ── confirmation modals pop in, they don't just appear ──────────
             .alert-pop: centred dialogs (desktop sign-out/restore/export,
             and Settings' inline wipe/delete-account warnings) scale up
             with a touch of overshoot, like an iOS alert. The keyframe
             stops below aren't hand-picked — they're src/lib/spring.js's
             own mass-spring-damper integrator (stiffness 360, damping 22,
             scale 0.9→1) sampled at 21 even steps, baked into a real
             @keyframes rule so the entrance is genuine spring physics
             rather than a cubic-bezier approximation of one, while still
             playing as an ordinary CSS animation — untouched by
             useMountTransition (see useMountTransition.js), which only
             times the *exit* (unchanged below).
             .sheet-pop: mobile bottom sheets slide up instead — a sheet
             anchored to the screen edge scaling from its centre would
             look broken.
             .modal-pop: Settings' desktop popover cards — same spring as
             alert-pop (scale 0.92→1, same 360/22), keyframed around the
             translate(-50%,-50%) centering modalBoxStyle already sets
             inline, so the pop doesn't fight that positioning. ── */
        @keyframes alertPop{
          0%{opacity:0;transform:scale(0.9)}5%{opacity:0.33;transform:scale(0.9062)}10%{opacity:0.578;transform:scale(0.92)}15%{opacity:0.756;transform:scale(0.9375)}20%{opacity:0.875;transform:scale(0.9554)}25%{opacity:0.947;transform:scale(0.9719)}30%{opacity:0.984;transform:scale(0.9856)}35%{opacity:0.998;transform:scale(0.9961)}40%{opacity:1;transform:scale(1.0034)}45%{opacity:1;transform:scale(1.0078)}50%{opacity:1;transform:scale(1.0099)}55%{opacity:1;transform:scale(1.0102)}60%{opacity:1;transform:scale(1.0092)}65%{opacity:1;transform:scale(1.0076)}70%{opacity:1;transform:scale(1.0058)}75%{opacity:1;transform:scale(1.004)}80%{opacity:1;transform:scale(1.0024)}85%{opacity:1;transform:scale(1.0011)}90%{opacity:1;transform:scale(1.0001)}95%{opacity:1;transform:scale(0.9995)}100%{opacity:1;transform:scale(1)}
        }
        .alert-pop{animation:alertPop 0.377s linear}
        @keyframes sheetPop{from{opacity:0;transform:translateY(28px)}to{opacity:1;transform:translateY(0)}}
        .sheet-pop{animation:sheetPop 0.32s cubic-bezier(.32,.72,0,1)}
        @keyframes modalPop{
          0%{opacity:0;transform:translate(-50%,-50%) scale(0.92)}5%{opacity:0.33;transform:translate(-50%,-50%) scale(0.9249)}10%{opacity:0.578;transform:translate(-50%,-50%) scale(0.936)}15%{opacity:0.756;transform:translate(-50%,-50%) scale(0.95)}20%{opacity:0.875;transform:translate(-50%,-50%) scale(0.9644)}25%{opacity:0.947;transform:translate(-50%,-50%) scale(0.9761)}30%{opacity:0.984;transform:translate(-50%,-50%) scale(0.9874)}35%{opacity:0.998;transform:translate(-50%,-50%) scale(0.9961)}40%{opacity:1;transform:translate(-50%,-50%) scale(1.0022)}45%{opacity:1;transform:translate(-50%,-50%) scale(1.006)}50%{opacity:1;transform:translate(-50%,-50%) scale(1.0078)}55%{opacity:1;transform:translate(-50%,-50%) scale(1.0082)}60%{opacity:1;transform:translate(-50%,-50%) scale(1.0076)}65%{opacity:1;transform:translate(-50%,-50%) scale(1.0064)}70%{opacity:1;transform:translate(-50%,-50%) scale(1.005)}75%{opacity:1;transform:translate(-50%,-50%) scale(1.0037)}80%{opacity:1;transform:translate(-50%,-50%) scale(1.0023)}85%{opacity:1;transform:translate(-50%,-50%) scale(1.0012)}90%{opacity:1;transform:translate(-50%,-50%) scale(1.0003)}95%{opacity:1;transform:translate(-50%,-50%) scale(0.9997)}100%{opacity:1;transform:translate(-50%,-50%) scale(1)}
        }
        .modal-pop{animation:modalPop 0.371s linear}
        /* ── …and mirror it on the way out ────────────────────────────────
             Paired with useMountTransition (see useMountTransition.js):
             every alert-pop/sheet-pop overlay above (Sign Out, Restore,
             Export, chart modal, calendar day-detail/create-day confirm,
             the date picker) now keeps rendering for 220ms after it closes
             so this "-out" class can play instead of the dialog just
             hard-cutting away. Reverses the same curve family the entrance
             used rather than a plain fade, so the close reads as the open
             running backward. .ov-in/.ov-out do the same for each
             overlay's semi-transparent backdrop. modal-pop.pop-out below
             extends this to Settings' five desktop popovers too — left out
             of an earlier pass on the mistaken assumption they'd made the
             same "closing loses less" call as accordion-in's own asymmetry;
             re-reading that comment, it's only ever about accordion-in
             itself, so there was no actual reason left to skip these. */
        @keyframes alertPopOut{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(0.92)}}
        .alert-pop.pop-out{animation:alertPopOut 0.2s cubic-bezier(.4,0,1,1) forwards}
        @keyframes sheetPopOut{from{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(28px)}}
        .sheet-pop.pop-out{animation:sheetPopOut 0.22s cubic-bezier(.4,0,1,1) forwards}
        @keyframes modalPopOut{from{opacity:1;transform:translate(-50%,-50%) scale(1)}to{opacity:0;transform:translate(-50%,-50%) scale(0.92)}}
        .modal-pop.pop-out{animation:modalPopOut 0.2s cubic-bezier(.4,0,1,1) forwards}
        @keyframes ovFadeIn{from{opacity:0}to{opacity:1}}
        @keyframes ovFadeOut{from{opacity:1}to{opacity:0}}
        .ov-in{animation:ovFadeIn 0.22s ease}
        .app-select-sheet{animation:appSheetIn 0.24s cubic-bezier(.2,.8,.2,1)}
        .app-select-sheet.out{animation:appSheetOut 0.16s ease forwards}
        .app-select-pop{animation:appPopIn 0.14s ease-out;transform-origin:top center}
        .app-select-pop.out{animation:appPopOut 0.14s ease forwards}
        @keyframes appSheetIn{from{transform:translateY(100%)}to{transform:translateY(0)}}
        @keyframes appSheetOut{from{transform:translateY(0)}to{transform:translateY(100%)}}
        @keyframes appPopIn{from{opacity:0;transform:translateY(-4px) scale(0.98)}to{opacity:1;transform:none}}
        @keyframes appPopOut{from{opacity:1}to{opacity:0}}
        .ov-out{animation:ovFadeOut 0.2s ease forwards}
        /* ── the two dismissible top banners collapse their own height on
             the way out instead of the content underneath jumping up the
             instant they're cut (see dismissBackupReminder/dismissFYRollover
             pairing this with a 340ms setTimeout before the row actually
             unmounts). max-height rather than height since these banners'
             own height is never set explicitly — auto height can't be
             animated directly, and 90px comfortably clears the tallest of
             the two (FY rollover's two-line body) with room to spare. ── */
        @keyframes bannerCollapse{from{max-height:90px;opacity:1;padding-top:12px;padding-bottom:12px}to{max-height:0;opacity:0;padding-top:0;padding-bottom:0}}
        .banner-collapsing{animation:bannerCollapse 0.34s cubic-bezier(.4,0,.2,1) forwards}
        /* ── time wheel picker (TimeSelect.jsx) — hides the scrollbar on
             its two scroll-snap columns; scrollbar-width is set inline
             (works cross-property in React), but hiding WebKit's scrollbar
             needs a real stylesheet rule, not an inline style. ── */
        .time-wheel-col{scrollbar-width:none;-ms-overflow-style:none;}
        .time-wheel-col::-webkit-scrollbar{display:none;}
        /* ── accordion reveal — Settings' five inline sections (mobile) and
             Dashboard's Salary Breakdown pop into view the instant their
             chevron finishes rotating rather than snapping in dead still;
             the desktop popover equivalents already get modal-pop. Only
             the open direction animates — closing loses less by vanishing
             instantly since attention's already moved on by then, and it
             keeps this from needing its own mirrored exit-state plumbing. ── */
        @keyframes accordionIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:translateY(0)}}
        .accordion-in{animation:accordionIn 0.28s cubic-bezier(.32,.72,0,1)}
        /* ── tab-chunk loading spinner — only ever visible for a beat on
             a slow connection's first visit to a given tab (each tab is
             its own lazy-loaded chunk, cached after that). ── */
        @keyframes tabSpin{to{transform:rotate(360deg)}}
        .tab-spinner{width:28px;height:28px;border-radius:50%;border:3px solid var(--border-2);border-top-color:var(--accent,#b8823f);animation:tabSpin 0.7s linear infinite;}
        @media (prefers-reduced-motion: reduce){
          .nav-ico{transition-duration:0.001ms}
          .claim-in{animation-duration:0.001ms}
          .fi-right{animation-duration:0.001ms}
          .fi-left{animation-duration:0.001ms}
          .save-pulse{animation-duration:0.001ms}
          .save-pulse-idle{animation-duration:0.001ms}
          .badge-pop{animation-duration:0.001ms}
          .tap-row{transition-duration:0.001ms}
          .toast-enter{animation-duration:0.001ms}
          .upd-pulse,.toast-up,.submit-pulse,.submit-pulse-strong{animation:none}
          .toast-leave{animation-duration:0.001ms}
          .toast-bar{animation-duration:0.001ms}
          .alert-pop{animation-duration:0.001ms}
          .sheet-pop{animation-duration:0.001ms}
          .modal-pop{animation-duration:0.001ms}
          .accordion-in{animation-duration:0.001ms}
          .alert-pop.pop-out{animation-duration:0.001ms}
          .sheet-pop.pop-out{animation-duration:0.001ms}
          .modal-pop.pop-out{animation-duration:0.001ms}
          .ov-in{animation-duration:0.001ms}
          .ov-out{animation-duration:0.001ms}
          .banner-collapsing{animation-duration:0.001ms}
        }
        /* ── Fluid mobile nav ───────────────────────────────────────────
           Six tabs at fixed sizes leave almost no slack on a 320px phone
           (an iPhone SE) — "Log Overtime" in particular ends up exactly
           filling its slot with nothing to spare, so anything that nudges
           it wider (a longer label, a larger system font) would break the
           row. clamp() scales the icons, labels and padding continuously
           with viewport width instead: small phones get proportionally
           smaller elements, while anything from ~390px up is pinned to the
           original sizes, so nothing changes on the phones that already
           fit comfortably. CSS width/height overrides the SVG's own
           width/height attributes, which can't take clamp() themselves. */
        nav .nav-ico svg{
          width:clamp(15px, 4.6vw, 18px) !important;
          height:clamp(15px, 4.6vw, 18px) !important;
        }
        nav .nav-ico-add svg{
          width:clamp(18px, 5.4vw, 21px) !important;
          height:clamp(18px, 5.4vw, 21px) !important;
        }
        nav .nav-lbl{ font-size:clamp(6.4px, 2.05vw, 8px) !important; letter-spacing:clamp(0.1px, 0.13vw, 0.5px) !important; }
        nav button{ padding-left:clamp(1px, 1vw, 4px) !important; padding-right:clamp(1px, 1vw, 4px) !important; }
        .hint-pulse{animation:subtlePulse 1.8s ease-in-out infinite}
        .backup-pulse{animation:backupPulse 1.4s ease-in-out infinite}
        .save-pulse-idle{animation:savePulseIdle 1.8s ease-in-out infinite}
        /* Two-column layouts on a computer only once there's room for them
           (sidebar is 250px); narrower windows keep the single column. */
        @media (min-width:1400px){.split-log{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:12px;align-items:stretch}.split-log>div{display:flex;flex-direction:column}.split-log>div>:last-child{flex:1 1 auto}}
        @media (min-width:1360px){.split-cal{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);column-gap:14px;align-items:start}}
        .fi{animation:fi 0.22s ease}
        .setup-pulse-urgent{animation:urgentPulse 1.5s ease-in-out infinite}
        input[type=number]::-webkit-outer-spin-button,input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none}
        input:focus,select:focus,textarea:focus{outline:2px solid #2563eb;outline-offset:-2px}
        input,select,textarea{font-size:16px}
        button:not(:disabled):active{opacity:0.8;transform:scale(0.96)}
        .coffee-sip .coffee-cup{transform-box:view-box;transform-origin:10px 14px;animation:coffee-sip 3s ease-in-out infinite}
        .coffee-sip .coffee-steam{animation:coffee-steam 3s ease-in-out infinite}
        @keyframes coffee-sip{0%,38%{transform:none;animation-timing-function:ease-out}46%{transform:translate(0,-2px) rotate(-4deg);animation-timing-function:ease-in-out}62%{transform:translate(3px,-7px) rotate(45deg)}76%{transform:translate(3.5px,-7.5px) rotate(48deg);animation-timing-function:ease-in-out}92%{transform:translate(0,0.5px) rotate(0deg);animation-timing-function:ease-out}96%{transform:translate(0,-0.6px)}100%{transform:none}}
        @keyframes coffee-steam{0%,40%{opacity:1}52%,90%{opacity:0}100%{opacity:1}}
        @media (prefers-reduced-motion: reduce){.coffee-sip .coffee-cup,.coffee-sip .coffee-steam{animation:none}}
        @media (max-width:359px){.month-pills{display:grid!important;grid-template-columns:repeat(6,1fr)}}
        /* Opt-out of the scale half of that press feedback for a real
           <button> that is both wide and has its actual tap target (a
           checkbox-style ring, usually) sitting near one edge rather than
           centered — CARMS's select-mode toggles are the case that
           surfaced this. Scaling a 600px-wide button 4% toward its own
           center moves a ring 12px from that edge by several px, which is
           nothing for a finger's contact area but enough that a real
           mouse — stationary between mousedown and mouseup — ends up
           released over the row that's now revealed beside the shrunk
           button instead of over the button itself, so the click is lost
           even though the button visibly took focus. Keeps the opacity
           dim from the rule above; only cancels the transform. */
        .tap-anchor:active{transform:none}
        button{transition:filter 0.15s ease}
        /* Keyboard-focus ring for buttons — inputs already get one above,
           buttons never did, so tabbing through the app on a keyboard/
           trackpad (or a screen reader's own focus cursor) left no visible
           indication of which control was focused. :focus-visible (not
           plain :focus) means this only shows for keyboard/assistive-tech
           focus, never as a lingering ring after an ordinary tap or click —
           the one thing that would have made this look like a regression
           on every existing touch interaction in the app. */
        button:focus-visible,[role="button"]:focus-visible{outline:2px solid #2563eb;outline-offset:2px;border-radius:6px}
        input[type=date]{-webkit-appearance:none;appearance:none;color-scheme:light;line-height:1.2}
        /* Same theme-detection pattern as every custom property in
           index.html — without this, the OS's native date-picker icon and
           popup stay light-themed even in dark mode, exactly the bug the
           old TimeSelect had before it was rebuilt. Corporate,
           Professional Light, Flagship, Heritage, Energy, Goji and Luftplane are fixed light looks,
           not dark-mode variants, so they're excluded here the same way an
           explicit "light" choice already is. */
        @media (prefers-color-scheme: dark){
          :root:not([data-theme="light"]):not([data-theme="corporate"]):not([data-theme="professional"]):not([data-theme="flagship"]):not([data-theme="heritage"]):not([data-theme="energy"]):not([data-theme="muji"]):not([data-theme="luftplane"]):not([data-theme="desktop90s"]):not([data-theme="tube"]):not([data-theme="miamidays"]):not([data-theme="claret"]):not([data-theme="barista"]) input[type=date]{color-scheme:dark}
        }
        :root[data-theme="dark"] input[type=date]{color-scheme:dark}
        :root[data-theme="midnight"] input[type=date]{color-scheme:dark}
        input[type=date]::-webkit-date-and-time-value{text-align:left}
        input[type=date]::-webkit-datetime-edit{padding:0}
        input[type=date]::-webkit-calendar-picker-indicator{background:transparent;cursor:pointer;opacity:0.55;padding:0;margin:0}
        .payslip-print-area{font-size-adjust:none;font-variant-numeric:tabular-nums;text-shadow:none}
        @media print{
          @page{size:A4;margin:12mm}
          .no-print{display:none !important}
          .payslip-print-area{position:static !important;inset:auto !important;width:100% !important;max-width:none !important;max-height:none !important;overflow:visible !important;background:#fff !important;padding:0 !important}
          .payslip-print-doc{box-shadow:none !important;border-radius:0 !important}
          body,html{background:#fff !important}
          body:has(> .print-root) > :not(.print-root){display:none !important}
          html:has(.print-root),body:has(> .print-root){height:auto !important;overflow:visible !important}
          .print-root{position:static !important}
          .print-root .payslip-print-doc{max-width:none !important;padding:0 !important}
        }
      `}</style>

      <div className="no-print"><ToastStack toasts={toasts} onDismiss={dismissToast} isWide={isWide}/></div>

      {/* ── header ── */}
      <header className="no-print app-header tx-header" style={S.hdr}>
        <div style={{display:'flex',alignItems:'center',gap:'8px',minWidth:0}}>
          <ClockCashIcon width={28} height={19}/>
          <div style={{display:'flex',flexDirection:'column',lineHeight:1.2,minWidth:0,overflow:'hidden'}}>
            <span style={{fontSize:'19px',fontWeight:900,background:'var(--title-grad)',WebkitBackgroundClip:'text',WebkitTextFillColor:'transparent',letterSpacing:'-0.4px',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>Overtime &amp; Shift Tracker</span>
            <span style={{fontSize:'13px',fontWeight:700,color:'var(--quiet)',letterSpacing:'0.2px',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>by Adam Stephens</span>
          </div>
        </div>
        <div style={{display:'flex',alignItems:'center',justifyContent:'flex-end',flexShrink:0,gap:'8px'}}>
          {/* Desktop-only, hidden here — the fixed sidebar already carries
              its own persistent Sync button at all times, so this would
              just be a second one doing the exact same thing. */}
          {session&&!isWide&&(
            // No room for a visible "Synced Xm ago" line in this compact
            // header pill (the sidebar's equivalent button has it, below)
            // — a title attribute at least surfaces it on hover for anyone
            // on a mouse, at zero layout cost.
            (()=>{ const pend = !syncJustSucceeded && !manualSyncing && unsynced.length>0; const col = syncJustSucceeded?'#059669':pend?'var(--text-amber-deep)':'#2563eb'; return (
            <button onClick={handleManualSync} disabled={manualSyncing} aria-label={pend?`Sync now: ${unsynced.length} not synced`:'Sync now'} title={pend?`${unsynced.length} change${unsynced.length!==1?'s':''} not synced yet`:lastSyncedAt?`Last synced ${fmtRelTime(lastSyncedAt)}`:undefined} style={{display:'flex',alignItems:'center',gap:'6px',padding:'8px 13px',background:syncJustSucceeded?'var(--tint-green)':pend?'var(--tint-amber)':'var(--tint-blue)',border:'1px solid var(--border-2)',borderRadius:'9px',color:col,fontWeight:800,fontSize:'11px',fontFamily:'inherit',cursor:manualSyncing?'default':'pointer',whiteSpace:'nowrap',transition:'background 0.3s, color 0.3s'}}>
              <span style={{display:'flex',animation:manualSyncing?'spin 0.8s linear infinite':'none'}}><Ico n={syncJustSucceeded?'check':'refresh'} s={13} c={col}/></span> {syncJustSucceeded?'Synced':pend?`Sync · ${unsynced.length}`:'Sync'}
            </button>); })()
          )}
        </div>
      </header>

      {/* ── seasonal: Festive theme is available (shown once a season) ── */}
      {festiveNotice&&(
        <div onClick={()=>closeFestiveNotice(false)} className="ov-in" style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.45)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',padding:'16px',zIndex:400}}>
          <div role="dialog" aria-modal="true" aria-label="Festive theme available" onClick={e=>e.stopPropagation()} className="alert-pop" style={{background:'#0e2419',color:'#fbf7ee',borderRadius:'20px',border:'1px solid rgba(232,182,76,0.45)',width:'100%',maxWidth:'380px',padding:'26px 22px 20px',boxSizing:'border-box',position:'relative',boxShadow:'0 24px 64px rgba(0,0,0,0.4)',textAlign:'center',overflow:'hidden'}}>
            <div aria-hidden="true" className="festive-notice-lights"/>
            <div style={{fontSize:'34px',lineHeight:1,margin:'8px 0 10px'}}>🎄</div>
            <div style={{fontSize:'17px',fontWeight:900,marginBottom:'6px'}}>The Festive theme is here</div>
            <div style={{fontSize:'13px',color:'#cfd9cf',lineHeight:1.55,marginBottom:'18px'}}>Pine green, berry red and twinkling fairy lights, available until 31 December. Your current theme stays as it is unless you switch, and comes back on its own when the season ends.</div>
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={()=>closeFestiveNotice(true)} style={{flex:1,padding:'12px',background:'#c8102e',border:'none',borderRadius:'11px',color:'#fff',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Try it</button>
              <button onClick={()=>closeFestiveNotice(false)} style={{flex:1,padding:'12px',background:'rgba(255,255,255,0.08)',border:'none',borderRadius:'11px',color:'#fbf7ee',fontWeight:700,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Not now</button>
            </div>
            <div style={{fontSize:'11px',color:'#93a99a',marginTop:'12px'}}>You can switch any time from the theme menu</div>
          </div>
        </div>
      )}

      {luchaNotice&&(
        <div onClick={()=>closeLuchaNotice(false)} className="ov-in" style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.45)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',padding:'16px',zIndex:400}}>
          <div role="dialog" aria-modal="true" aria-label="New Lucha Libre theme in Specials" onClick={e=>e.stopPropagation()} className="alert-pop" style={{background:'#fff8e8',color:'#1d1a16',borderRadius:'18px',border:'2.5px solid #1d1a16',boxShadow:'6px 6px 0 #1d1a16',width:'100%',maxWidth:'380px',padding:'30px 22px 20px',boxSizing:'border-box',position:'relative',textAlign:'center',overflow:'hidden',fontFamily:"'Barlow Semi Condensed',system-ui,sans-serif"}}>
            <div aria-hidden="true" style={{position:'absolute',left:0,right:0,top:0,height:'14px',background:'repeating-linear-gradient(90deg,#e4007c 0 22px,transparent 22px 27px,#ff7f11 27px 49px,transparent 49px 54px,#00a676 54px 76px,transparent 76px 81px,#1e88e5 81px 103px,transparent 103px 108px,#ffc93c 108px 130px,transparent 130px 135px)'}}/>
            <svg aria-hidden="true" width="56" height="56" viewBox="-8 -8 16 16" style={{display:'block',margin:'0 auto 8px'}}>
              <circle cx="0" cy="0" r="7" fill="#c8102e" stroke="#1d1a16" strokeWidth="0.6"/>
              <path d="M-6,-3.2 C-2.5,-7.5 2.5,-7.5 6,-3.2 C2.5,-4.8 -2.5,-4.8 -6,-3.2 Z" fill="#00805a"/>
              <path d="M-5.2,-0.6 C-4.2,-3 -1.2,-3 -0.6,-0.6 C-1.2,1.6 -4.2,1.6 -5.2,-0.6 Z M5.2,-0.6 C4.2,-3 1.2,-3 0.6,-0.6 C1.2,1.6 4.2,1.6 5.2,-0.6 Z" fill="#ffc93c"/>
              <ellipse cx="-2.9" cy="-0.6" rx="1.2" ry="0.85" fill="#fff"/><ellipse cx="2.9" cy="-0.6" rx="1.2" ry="0.85" fill="#fff"/>
              <ellipse cx="0" cy="3.6" rx="1.6" ry="0.9" fill="#c98a5a"/>
            </svg>
            <div style={{fontFamily:"'Bungee',Impact,sans-serif",fontSize:'19px',color:'#c8102e',textShadow:'2px 2px 0 #ffc93c',marginBottom:'6px'}}>¡Lucha Libre!</div>
            <div style={{fontSize:'15px',fontWeight:800,marginBottom:'6px'}}>A new theme is in Specials</div>
            <div style={{fontSize:'13.5px',color:'#4a3f33',lineHeight:1.5,marginBottom:'18px'}}>A lucha poster look with a masked luchador flipping round the ring, available until 31 January. Your current theme stays as it is unless you switch.</div>
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={()=>closeLuchaNotice(true)} style={{flex:1,padding:'12px',background:'#c8102e',border:'2px solid #1d1a16',borderRadius:'11px',color:'#fff',fontWeight:800,fontSize:'14px',fontFamily:'inherit',cursor:'pointer'}}>Try it</button>
              <button onClick={()=>closeLuchaNotice(false)} style={{flex:1,padding:'12px',background:'#f2e4c4',border:'2px solid #1d1a16',borderRadius:'11px',color:'#1d1a16',fontWeight:800,fontSize:'14px',fontFamily:'inherit',cursor:'pointer'}}>Not now</button>
            </div>
            <div style={{fontSize:'12px',color:'#7a6a55',marginTop:'12px'}}>Find it any time under Specials in the theme menu</div>
          </div>
        </div>
      )}

      {/* ── sign-out confirmation — bottom sheet, same pattern as the export
           modal, with an explicit close (×) as well as Cancel ── */}
      {signOutMounted&&(
        <div onClick={()=>setSignOutConfirmOpen(false)} className={signOutConfirmOpen?'ov-in':'ov-out'} style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.4)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',padding:isWide?0:'16px',zIndex:60}}>
          <div ref={signOutTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Sign out?" onClick={e=>e.stopPropagation()} className={'alert-pop'+(signOutConfirmOpen?'':' pop-out')} style={{overscrollBehavior:'contain',background:'var(--surface)',borderRadius:'20px',border:isWide?'none':'1px solid var(--border)',width:'100%',maxWidth:isWide?'430px':'400px',padding:'20px',boxSizing:'border-box',position:'relative',boxShadow:'0 24px 64px rgba(0,0,0,0.28)'}}>
            <button onClick={()=>setSignOutConfirmOpen(false)} aria-label="Close" style={{position:'absolute',top:'14px',right:'14px',width:'28px',height:'28px',display:'flex',alignItems:'center',justifyContent:'center',background:'var(--chip-bg)',border:'none',borderRadius:'50%',cursor:'pointer'}}>
              <Ico n="x" s={14} c="var(--muted)"/>
            </button>
            {unsynced.length>0 ? (<>
              <div style={{width:'42px',height:'42px',borderRadius:'50%',background:'var(--tint-amber)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 10px'}}><Ico n="bell" s={20} c="var(--text-amber-deep)"/></div>
              <div style={{fontSize:'15px',fontWeight:900,marginBottom:'6px',textAlign:'center'}}>{unsynced.length===1?'1 change hasn\u2019t synced':`${unsynced.length} changes haven\u2019t synced`}</div>
              <div style={{fontSize:'12.5px',color:'var(--muted)',textAlign:'center',marginBottom:'12px',lineHeight:1.5}}>Signing out (on all your devices) removes your data from this device. {unsynced.length===1?'This isn\u2019t':'These aren\u2019t'} in the cloud yet and would be lost:</div>
              <div style={{background:'var(--tint-amber)',borderRadius:'11px',padding:'10px 12px',marginBottom:'16px',display:'flex',flexDirection:'column',gap:'4px'}}>
                {unsynced.slice(0,4).map(u=><div key={u.key} style={{fontSize:'12.5px',fontWeight:700,color:'var(--text-amber-deep)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{u.text}</div>)}
                {unsynced.length>4&&<div style={{fontSize:'12px',fontWeight:700,color:'var(--text-amber-deep)',opacity:0.8}}>and {unsynced.length-4} more</div>}
              </div>
              <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
                <button onClick={handleManualSync} disabled={manualSyncing} style={{padding:'12px',background:BRASS,border:'none',borderRadius:'11px',color:'#fff',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:manualSyncing?'default':'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:'7px'}}><span style={{display:'flex',animation:manualSyncing?'spin 0.8s linear infinite':'none'}}><Ico n="refresh" s={14} c="#fff"/></span>{manualSyncing?'Syncing\u2026':'Sync now'}</button>
                <button onClick={handleExport} style={{padding:'12px',background:'var(--chip-bg)',border:'none',borderRadius:'11px',color:'var(--ink)',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Download a backup</button>
                <div style={{display:'flex',gap:'8px'}}>
                  <button onClick={()=>{ setSignOutConfirmOpen(false); handleSignOut(); }} style={{flex:1,padding:'12px',background:'var(--tint-red)',border:'none',borderRadius:'11px',color:'var(--text-red-deep)',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Sign out anyway</button>
                  <button onClick={()=>setSignOutConfirmOpen(false)} style={{flex:1,padding:'12px',background:'transparent',border:'none',borderRadius:'11px',color:'var(--muted)',fontWeight:700,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Cancel</button>
                </div>
              </div>
            </>) : (<>
            <div style={{fontSize:'15px',fontWeight:900,marginBottom:'6px',textAlign:'center'}}>Sign out?</div>
            <div style={{fontSize:'12px',color:'var(--muted)',textAlign:'center',marginBottom:'18px',lineHeight:1.5}}>This signs you out on all your devices, and you'll need your password again to get back in. Everything's synced, so it'll all be here when you do.</div>
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={()=>{ setSignOutConfirmOpen(false); handleSignOut(); }} style={{flex:1,padding:'12px',background:BRASS,border:'none',borderRadius:'11px',color:'#fff',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Sign out</button>
              <button onClick={()=>setSignOutConfirmOpen(false)} style={{flex:1,padding:'12px',background:'transparent',border:'none',borderRadius:'11px',color:'var(--muted)',fontWeight:700,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Cancel</button>
            </div>
            </>)}
          </div>
        </div>
      )}

      {/* ── leaving an edit with unsaved changes ── */}
      {discardMounted&&discardAskV&&(
        <div onClick={()=>setDiscardAsk(null)} className={discardAsk?'ov-in':'ov-out'} style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.4)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',padding:isWide?0:'16px',zIndex:60}}>
          <div ref={discardTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Discard your changes?" onClick={e=>e.stopPropagation()} className={'alert-pop'+(discardAsk?'':' pop-out')} style={{background:'var(--surface)',borderRadius:'20px',border:isWide?'none':'1px solid var(--border)',width:'100%',maxWidth:isWide?'430px':'400px',padding:'20px',boxSizing:'border-box',position:'relative',boxShadow:'0 24px 64px rgba(0,0,0,0.28)'}}>
            <button onClick={()=>setDiscardAsk(null)} aria-label="Close" style={{position:'absolute',top:'14px',right:'14px',width:'28px',height:'28px',display:'flex',alignItems:'center',justifyContent:'center',background:'var(--chip-bg)',border:'none',borderRadius:'50%',cursor:'pointer'}}>
              <Ico n="x" s={14} c="var(--muted)"/>
            </button>
            <div style={{fontSize:'15px',fontWeight:900,marginBottom:'6px',textAlign:'center',padding:'0 26px'}}>Discard your changes?</div>
            <div style={{fontSize:'12.5px',color:'var(--muted)',textAlign:'center',marginBottom:'18px',lineHeight:1.5}}>You've changed the shift on {discardAskV.date?longDay(discardAskV.date):'this day'}. Leaving now loses those changes.</div>
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={()=>setDiscardAsk(null)} style={{flex:1,padding:'12px',background:BRASS,border:'none',borderRadius:'11px',color:'#fff',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Keep editing</button>
              <button onClick={()=>{ const go=discardAsk?.go; setDiscardAsk(null); endEdit(); if(go) go(); }} style={{flex:1,padding:'12px',background:'var(--tint-red)',border:'none',borderRadius:'11px',color:'var(--text-red-deep)',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Discard changes</button>
            </div>
          </div>
        </div>
      )}

      {restoreMounted&&pendingRestoreV&&(()=>{
        const r = pendingRestoreV;
        const ids = new Set(r.entries.map(e=>e.id));
        const dropped = entries.filter(e=>!ids.has(e.id)).length;
        const toilN = r.toilTaken.length;
        const when = r.exportedAt ? longDay(localDateStr(new Date(r.exportedAt))) : null;
        const pp = r.settings?.service || (r.settings ? null : settings?.service);
        const facts = [`${r.entries.length} shift${r.entries.length!==1?'s':''}`, `${toilN} TOIL taken`, pp].filter(Boolean).join(', ');
        const close = ()=>{ setRestoreConfirmOpen(false); setTimeout(()=>setPendingRestore(null), 240); };
        return (
        <div onClick={close} className={restoreConfirmOpen?'ov-in':'ov-out'} style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.4)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',padding:isWide?0:'16px',zIndex:60}}>
          <div ref={restoreTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Replace your data with this backup?" onClick={e=>e.stopPropagation()} className={'alert-pop'+(restoreConfirmOpen?'':' pop-out')} style={{overscrollBehavior:'contain',background:'var(--surface)',borderRadius:'20px',border:isWide?'none':'1px solid var(--border)',width:'100%',maxWidth:isWide?'430px':'400px',padding:'20px',boxSizing:'border-box',position:'relative',boxShadow:'0 24px 64px rgba(0,0,0,0.28)'}}>
            <button onClick={close} aria-label="Close" style={{position:'absolute',top:'14px',right:'14px',width:'28px',height:'28px',display:'flex',alignItems:'center',justifyContent:'center',background:'var(--chip-bg)',border:'none',borderRadius:'50%',cursor:'pointer'}}>
              <Ico n="x" s={14} c="var(--muted)"/>
            </button>
            <div style={{fontSize:'15px',fontWeight:900,marginBottom:'10px',textAlign:'center',padding:'0 26px'}}>Replace your data with this backup?</div>
            <div style={{fontSize:'12.5px',color:'var(--muted)',lineHeight:1.55,display:'flex',flexDirection:'column',gap:'8px',marginBottom:'16px'}}>
              <div>{when?<>Backup from <strong style={{color:'var(--ink)'}}>{when}</strong>: </>:<>This backup has </>}{facts}.</div>
              {dropped>0&&<div style={{background:'var(--tint-red)',color:'var(--text-red-deep)',borderRadius:'10px',padding:'8px 10px',fontWeight:700}}>{dropped} of your current shift{dropped!==1?'s aren\u2019t':' isn\u2019t'} in this backup. {dropped!==1?'They\u2019ll':'It\u2019ll'} be removed from this device{session?' and from your account on every device':''}.</div>}
              <div>We'll keep a copy of what's here now, so you can undo straight after.</div>
            </div>
            <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
              <button onClick={()=>applyRestore(true)} style={{padding:'12px',background:BRASS,border:'none',borderRadius:'11px',color:'#fff',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Back up current, then restore</button>
              <button onClick={()=>applyRestore(false)} style={{padding:'12px',background:'var(--tint-red)',border:'none',borderRadius:'11px',color:'var(--text-red-deep)',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Restore without backup</button>
              <button onClick={close} style={{padding:'12px',background:'transparent',border:'none',borderRadius:'11px',color:'var(--muted)',fontWeight:700,fontSize:'13px',fontFamily:'inherit',cursor:'pointer'}}>Cancel</button>
            </div>
          </div>
        </div>
        ); })()}

      {/* ── offline indicator — purely informational, never dismissible by
           hand (it reflects real connectivity, not a choice), and not the
           amber/blue "something to act on" tone the two banners below use —
           local-first means nothing actually breaks with no signal, so this
           just says so rather than reading like a warning. ── */}
      {offlineMounted&&(
        <div className={"fi no-print"+(!isOffline?' banner-collapsing':'')} style={{background:'var(--chip-bg)',borderBottom:'1px solid var(--border-2)',padding:'10px 14px',display:'flex',alignItems:'center',gap:'9px',flexShrink:0,zIndex:15,overflow:'hidden'}}>
          <Ico n="wifiOff" s={14} c="var(--quiet)"/>
          <div style={{fontSize:'11px',fontWeight:700,color:'var(--muted)',lineHeight:1.4}}>No connection — you're working from your last saved data on this device.</div>
        </div>
      )}

      {/* ── monthly backup reminder — optional, dismissible, never blocks the app ──
           dismissBackupReminder/dismissFYRollover below play the collapse-and-
           fade exit (see .banner-collapsing) before actually clearing the
           show* flag, instead of the content underneath jumping up the
           instant these are cut. ── */}
      {(showBackupReminder||bannerClosing==='backup')&&(
        <div className={"fi no-print"+(bannerClosing==='backup'?' banner-collapsing':'')} style={{background:'var(--tint-blue)',borderBottom:'1px solid var(--border-2)',padding:'12px 14px',display:'flex',alignItems:'flex-start',gap:'10px',flexShrink:0,zIndex:15,overflow:'hidden'}}>
          <div style={{background:'var(--tint-blue-2)',borderRadius:'13px',padding:'7px',flexShrink:0}}><Ico n="shield" s={15} c="#2563eb"/></div>
          <div style={{flex:1}}>
            <div style={{fontWeight:900,fontSize:'12px',color:'var(--text-navy)',marginBottom:'2px'}}>Time for a backup</div>
            <div style={{fontSize:'11px',color:'#3b82f6',lineHeight:1.4,marginBottom:'8px'}}>It's been a month — worth downloading a fresh backup of your records.</div>
            <div style={{display:'flex',gap:'7px'}}>
              <button onClick={goBackupNow} style={{background:BRASS,border:'none',borderRadius:'8px',padding:'6px 13px',fontWeight:800,fontSize:'11.5px',color:'#fff',cursor:'pointer',fontFamily:'inherit'}}>Back up now</button>
              <button onClick={dismissBackupReminder} style={{background:'none',border:'none',padding:'6px 4px',fontWeight:700,fontSize:'10px',color:'var(--muted)',cursor:'pointer',fontFamily:'inherit'}}>Not now</button>
            </div>
          </div>
          <button onClick={dismissBackupReminder} aria-label="Dismiss" style={{background:'none',border:'none',cursor:'pointer',padding:'2px',flexShrink:0}}><Ico n="x" s={15} c="#94a3b8"/></button>
        </div>
      )}

      {/* ── financial year rollover — one-time, dismissible, never blocks the app ── */}
      {(showFYRollover||bannerClosing==='fy')&&(
        <div className={"fi no-print"+(bannerClosing==='fy'?' banner-collapsing':'')} style={{background:'var(--tint-blue)',borderBottom:'1px solid var(--border-2)',padding:'12px 14px',display:'flex',alignItems:'flex-start',gap:'10px',flexShrink:0,zIndex:15,overflow:'hidden'}}>
          <div style={{background:'var(--tint-blue-2)',borderRadius:'13px',padding:'7px',flexShrink:0}}><Ico n="star" s={15} c="#2563eb"/></div>
          <div style={{flex:1}}>
            <div style={{fontWeight:900,fontSize:'12px',color:'var(--text-navy)',marginBottom:'2px'}}>Welcome to tax year {CURRENT_FY_YEAR}/{(CURRENT_FY_YEAR+1).toString().slice(-2)}</div>
            <div style={{fontSize:'11px',color:'#3b82f6',lineHeight:1.4,marginBottom:'8px'}}>Your {CURRENT_FY_YEAR-1}/{CURRENT_FY_YEAR.toString().slice(-2)} year is complete — find it any time under More.. → Archived tax years.</div>
            <div style={{display:'flex',gap:'7px'}}>
              <button onClick={()=>{dismissFYRollover();setTab('settings');}} style={{background:BRASS,border:'none',borderRadius:'8px',padding:'6px 13px',fontWeight:800,fontSize:'11.5px',color:'#fff',cursor:'pointer',fontFamily:'inherit'}}>View last year</button>
              <button onClick={dismissFYRollover} style={{background:'none',border:'none',padding:'6px 4px',fontWeight:700,fontSize:'10px',color:'var(--muted)',cursor:'pointer',fontFamily:'inherit'}}>Got it</button>
            </div>
          </div>
          <button onClick={dismissFYRollover} aria-label="Dismiss" style={{background:'none',border:'none',cursor:'pointer',padding:'2px',flexShrink:0}}><Ico n="x" s={15} c="#94a3b8"/></button>
        </div>
      )}

      {/* position:relative — the positioning context for the More.. tab's
           desktop popup cards below, so they centre on this sidebar-
           excluded content area (main+aside) rather than the full browser
           viewport, and stay put regardless of main's own internal scroll
           (this row itself never scrolls — only <main> does, internally). ── */}
      <div ref={contentWrapRef} style={{display:'flex',flex:1,overflow:'hidden',position:'relative'}}>
      {/* pull-to-refresh indicator — sits in the gap main's own paddingTop
           opens up below, rather than needing main itself to be a
           positioning context. Just the pull/armed states now — a
           chevron + "Pull to sync" while still dragging, the chevron
           flipped + "Release to sync" (brass, matching the haptic tap
           that fires at the same instant on Android) once past the
           trigger distance. It used to hold open through the sync itself
           with a third spinner + "Syncing…" state, but that meant the
           spring-close animation and that content swap were both
           happening at once — two different kinds of motion competing
           in the same beat, which read as stutter rather than one clean
           settle. It now springs shut the instant you let go regardless
           of outcome; "it's syncing" is the header Sync icon's job (it
           already spins for the whole sync, whatever triggered it), not
           this indicator's. The label still carries the pull/armed
           distinction on its own since the haptic cue is Android-only —
           iOS Safari has no Vibration API at all (haptics.js). Fades in
           quickly (over the first ~24px) rather than waiting for the full
           pull, so it doesn't read as "did that even register?" early on.
           The chevron's rotation tracks pull progress continuously (0°
           at the start, a full 180° right at the trigger) instead of
           snapping between two fixed angles — it should turn with your
           finger, the same way a real UIRefreshControl's spinner tracks
           the drag, not flip once you cross an invisible line. pullY
           itself is spring-animated (real mass/stiffness/damping, not a
           canned curve) both while dragging — 1:1 with the finger — and
           while settling shut on release, so height/opacity/rotation
           below just bind straight to it every frame with no CSS
           transition of their own; only the armed/unarmed label color is
           a discrete flip that still gets a short CSS fade. */}
      {pullY>0&&(
        <div className="no-print" style={{position:'absolute',top:0,left:0,right:0,height:pullY+'px',display:'flex',alignItems:'flex-end',justifyContent:'center',gap:'7px',paddingBottom:'12px',pointerEvents:'none',zIndex:5,opacity:Math.min(1,pullY/24)}}>
          <span style={{display:'flex',transform:`rotate(${Math.min(180,(pullY/PULL_TRIGGER)*180)}deg) scale(${pullArmed?1.1:1})`}}><Ico n="cD" s={16} c={pullArmed?BRASS:'var(--quiet)'} w={2.5}/></span>
          <span style={{fontSize:'11px',fontWeight:800,color:pullArmed?BRASS:'var(--muted)',transition:pullColorTransition}}>{pullArmed?'Release to sync':'Pull to sync'}</span>
        </div>
      )}
      <main ref={mainRef} className="no-print tx-page" style={{...S.main, paddingTop:pullY||undefined}}>
      <TabErrorBoundary key={tab}>
      <Suspense fallback={<div style={{display:'flex',alignItems:'center',justifyContent:'center',minHeight:'50vh'}}><div className="tab-spinner"/></div>}>

        {/* ══════════════════════════════════════════ DASHBOARD */}
        {tab==='dashboard'&&(
          <TabDashboard
            setupFlow={setupFlow} showMonthInSummary={showMonthInSummary}
            animClass={tabAnimClass}
            isWide={isWide||tabletP} settings={settings} setTab={setTab} totals={totals}
            currPeriodIdx={currPeriodIdx} toilLedger={toilLedger} carmsOutstanding={carmsOutstanding}
            salaryBreakdownExpanded={salaryBreakdownExpanded} setSalaryBreakdownExpanded={setSalaryBreakdownExpanded}
            scrollToTaxImpact={scrollToTaxImpact} setTaxImpactExpanded={setTaxImpactExpanded}
            skipBreakdownReset={skipBreakdownReset} setBreakdownView={setBreakdownView} setCalPeriodIdx={setCalPeriodIdx}
            S={S} MONO={MONO} BRASS={BRASS} saveSett={saveSett}
            session={session} setSignOutConfirmOpen={setSignOutConfirmOpen}
          />
        )}

        {/* ══════════════════════════════════════════ LOG SHIFT */}
        {tab==='add'&&(
          <TabLogOvertime
            setupFlow={setupFlow}
            animClass={tabAnimClass}
            editing={editing} onCancelEdit={()=>leaveEditThen(()=>setTab('months'))}
            onDeleteEditing={()=>{ const id = editing.id; endEdit(); delEntry(id); setTab('months'); }} saveSett={saveSett} settings={settings} isWide={isWide}
            S={S} MONO={MONO} BRASS={BRASS} form={form} setForm={setForm} todayStr={todayStr} notesRef={notesRef}
            effectiveTier={effectiveTier} preview={preview} handleSave={handleSave} justSaved={justSaved}
            carmsToggleRef={carmsToggleRef} focusCarmsToggle={focusCarmsToggle}
            setDatePickerMonth={setDatePickerMonth} setDatePickerFor={setDatePickerFor}
            syncShiftTimesIntoForm={syncShiftTimesIntoForm}
          />
        )}

        {/* ══════════════════════════════════════════ BREAKDOWN */}
        {tab==='months'&&(
          <TabSummary
            animClass={tabAnimClass}
            isWide={isWide} S={S} MONO={MONO} BRASS={BRASS}
            stickyRef={stickyRef} mainRef={mainRef} monthRefs={monthRefs} entryRefs={entryRefs} calSwipeStartX={calSwipeStartX}
            breakdownView={breakdownView} setBreakdownView={setBreakdownView} defaultBreakdownView={defaultBreakdownView} setDefaultBreakdownView={setDefaultBreakdownView}
            currPeriodIdx={currPeriodIdx} calPeriodIdx={calPeriodIdx} setCalPeriodIdx={setCalPeriodIdx} expanded={expanded} setExpanded={setExpanded}
            calLegendExpanded={calLegendExpanded} setCalLegendExpanded={setCalLegendExpanded}
            focusEntryId={focusEntryId} confirmDel={confirmDel} setConfirmDel={setConfirmDel} setPulsePeriodIdx={setPulsePeriodIdx} setCarmsFilter={setCarmsFilter}
            setSelectedCalDay={setSelectedCalDay} setConfirmCreateDay={setConfirmCreateDay}
            PAY_PERIODS={PAY_PERIODS} fyEntries={fyEntries} totals={totals} carmsOutstanding={carmsOutstanding} todayStr={todayStr} entryNet={entryNet}
            calcEntry={calcEntry} crossPeriodInfo={crossPeriodInfo} renderDatePills={renderDatePills} renderFYTotalsCard={renderFYTotalsCard}
            openQuickSubmit={openQuickSubmit} jumpTo={jumpTo} snapToActiveMonth={snapToActiveMonth} startEdit={startEdit} delEntry={delEntry} setTab={setTab}
          />
        )}

        {/* ══════════════════════════════════════════ CARMS OUTSTANDING */}
        {tab==='carms'&&(
          <TabCarms animClass={tabAnimClass} MONO={MONO} BRASS={BRASS} isWide={isWide} carmsOutstanding={carmsOutstanding} carmsFilter={carmsFilter} setCarmsFilter={setCarmsFilter} periodGroupRefs={periodGroupRefs} pulsePeriodIdx={pulsePeriodIdx} startEdit={startEdit} setFocusCarmsToggle={setFocusCarmsToggle} carmsClaimNumbers={carmsClaimNumbers}
            carmsSelected={carmsSelected} toggleCarmsClaim={toggleCarmsClaim} toggleCarmsGroup={toggleCarmsGroup} selectCarmsClaim={selectCarmsClaim} openCarmsBulkConfirm={openCarmsBulkConfirm}/>
        )}

        {/* ══════════════════════════════════════════ TOIL */}
        {tab==='graph'&&(
          <TabToil animClass={tabAnimClass} isWide={isWide} setDatePickerFor={setDatePickerFor} setDatePickerMonth={setDatePickerMonth} S={S} MONO={MONO} toilLedger={toilLedger} showEntryById={showEntryById} BRASS={BRASS} toilTakenForm={toilTakenForm} setToilTakenForm={setToilTakenForm} addToilTaken={addToilTaken} deleteToilTaken={deleteToilTaken}/>
        )}

        {/* ══════════════════════════════════════════ SETTINGS */}
        {tab==='settings'&&(
          <TabSettings payYear={totals.periodBreakdown} openCustomDatePicker={openCustomDatePicker} openDedRequest={openDedRequest} setOpenDedRequest={setOpenDedRequest} setTab={setTab} addToast={addToast}
            animClass={tabAnimClass}
            isWide={isWide} S={S} MONO={MONO} BRASS={BRASS}
            savedBadge={savedBadge} themeMode={themeMode} setTheme={setTheme} pillShadow={THEME.pillShadow}
            configExpanded={configExpanded} setConfigExpanded={setConfigExpanded} configShown={configShown} configSetupIncomplete={configSetupIncomplete}
            justCompletedSetup={justCompletedSetup} setJustCompletedSetup={setJustCompletedSetup}
            taxImpactExpanded={taxImpactExpanded} setTaxImpactExpanded={setTaxImpactExpanded} taxImpactCardRef={taxImpactCardRef}
            taxCalcActualDetailOpen={taxCalcActualDetailOpen} setTaxCalcActualDetailOpen={setTaxCalcActualDetailOpen}
            taxCalcForecastDetailOpen={taxCalcForecastDetailOpen} setTaxCalcForecastDetailOpen={setTaxCalcForecastDetailOpen}
            financialYearsExpanded={financialYearsExpanded} setFinancialYearsExpanded={setFinancialYearsExpanded}
            exportDataExpanded={exportDataExpanded} setExportDataExpanded={setExportDataExpanded}
            dataManagementExpanded={dataManagementExpanded} setDataManagementExpanded={setDataManagementExpanded}
            settings={settings} saveSett={saveSett} taxView={taxView} entries={entries} currPeriodIdx={currPeriodIdx}
            setExportFormat={setExportFormat} setPayslipMode={setPayslipMode} setPayslipPeriodIdx={setPayslipPeriodIdx} setPayslipFYYear={setPayslipFYYear} setPayslipModalOpen={setPayslipModalOpen}
            session={session} handleExport={handleExport} pulseBackupBtn={pulseBackupBtn} setRestoreConfirmOpen={()=>fileRef.current&&fileRef.current.click()} fileRef={fileRef} handleImport={handleImport}
            wipeConf={wipeConf} setWipeConf={setWipeConf} handleWipe={handleWipe} wipingData={wipingData}
            deleteAcctConf={deleteAcctConf} setDeleteAcctConf={setDeleteAcctConf} deleteAcctTyped={deleteAcctTyped} setDeleteAcctTyped={setDeleteAcctTyped} handleDeleteAccount={handleDeleteAccount} deletingAcct={deletingAcct}
            changePwOpen={changePwOpen} setChangePwOpen={setChangePwOpen} newPw={newPw} setNewPw={setNewPw} newPw2={newPw2} setNewPw2={setNewPw2} handleChangePassword={handleChangePassword} changingPw={changingPw} changePwError={changePwError} setChangePwError={setChangePwError}
            setSignOutConfirmOpen={setSignOutConfirmOpen}
            contentWrapRef={contentWrapRef} modalBoxStyle={modalBoxStyle}
            yearsWithData={yearsWithData} setArchiveExpandedPeriod={setArchiveExpandedPeriod} setFySummaryPrintMode={setFySummaryPrintMode} setFySummaryYear={setFySummaryYear}
          />
        )}
      </Suspense>
      </TabErrorBoundary>
      </main>

      </div>

      {/* Financial Reports & Export — shared modal for both PDF and Spreadsheet formats */}
      {payslipMounted&&(()=>{
        const periodChoices = (currPeriodIdx>=0 ? PAY_PERIODS.slice(0,currPeriodIdx+1) : PAY_PERIODS).map((p,i)=>({...p,idx:i})).reverse();
        const rangeValid = payslipStart && payslipEnd && payslipEnd>=payslipStart;
        const canGenerate = payslipMode==='period' ? payslipPeriodIdx!=null : payslipMode==='financialYear' ? payslipFYYear!=null : rangeValid;
        const formatLabel = exportFormat==='csv' ? 'Spreadsheet' : 'PDF';
        return (
          <div onClick={()=>setPayslipModalOpen(false)} className={payslipModalOpen?'ov-in':'ov-out'} style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.4)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',padding:isWide?0:'16px',zIndex:60}}>
            <div ref={payslipTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Reports and export" onClick={e=>e.stopPropagation()} className={'alert-pop'+(payslipModalOpen?'':' pop-out')} style={{overscrollBehavior:'contain',background:'var(--surface)',borderRadius:'20px',border:isWide?'none':'1px solid var(--border)',width:'100%',maxWidth:isWide?'430px':'400px',padding:'20px',boxSizing:'border-box',maxHeight:'85%',overflowY:'auto',boxShadow:'0 24px 64px rgba(0,0,0,0.28)'}}>
              {exportFormat===null ? (
                <>
                  <div style={{fontSize:'15px',fontWeight:900,marginBottom:'4px'}}>Reports &amp; export</div>
                  <div style={{fontSize:'11px',color:'var(--quiet)',marginBottom:'18px'}}>Choose a format to continue</div>
                  <div style={{display:'flex',flexDirection:'column',gap:'10px'}}>
                    <button onClick={()=>setExportFormat('pdf')} style={{display:'flex',alignItems:'center',gap:'12px',padding:'16px',borderRadius:'13px',border:'1.5px solid var(--border-2)',background:'var(--tint-blue)',cursor:'pointer',fontFamily:'inherit',textAlign:'left'}}>
                      <div style={{background:'var(--tint-blue-2)',padding:'10px',borderRadius:'13px',flexShrink:0}}><Ico n="doc" s={18} c="#2563eb"/></div>
                      <div>
                        <div style={{fontWeight:900,fontSize:'13.5px',color:'var(--ink)'}}>PDF</div>
                        <div style={{fontSize:'10.5px',color:'var(--muted)',marginTop:'1px'}}>A formatted, printable summary</div>
                      </div>
                    </button>
                    <button onClick={()=>setExportFormat('csv')} style={{display:'flex',alignItems:'center',gap:'12px',padding:'16px',borderRadius:'13px',border:'1.5px solid var(--border-2)',background:'var(--tint-green)',cursor:'pointer',fontFamily:'inherit',textAlign:'left'}}>
                      <div style={{background:'var(--tint-green-2)',padding:'10px',borderRadius:'13px',flexShrink:0}}><Ico n="table" s={18} c="#059669"/></div>
                      <div>
                        <div style={{fontWeight:900,fontSize:'13.5px',color:'var(--ink)'}}>Spreadsheet</div>
                        <div style={{fontSize:'10.5px',color:'var(--muted)',marginTop:'1px'}}>An XLSX file for Excel, Sheets or Numbers</div>
                      </div>
                    </button>
                  </div>
                  <button onClick={()=>setPayslipModalOpen(false)} style={{width:'100%',background:'none',border:'none',padding:'14px',fontWeight:700,fontSize:'13px',color:'var(--muted)',cursor:'pointer',fontFamily:'inherit',marginTop:'8px'}}>Cancel</button>
                </>
              ) : (
              <>
              <div style={{fontSize:'15px',fontWeight:900,marginBottom:'4px'}}>Export to {formatLabel}</div>
              <div style={{fontSize:'11px',color:'var(--quiet)',marginBottom:'16px'}}>Choose a pay month, or set your own dates</div>

              <div style={{display:'flex',gap:'6px',background:'var(--chip-bg)',borderRadius:'12px',padding:'3px',marginBottom:'16px'}}>
                <button onClick={()=>setPayslipMode('period')} style={{flex:1,textAlign:'center',padding:'9px 4px',borderRadius:'9px',fontWeight:800,fontSize:'11.5px',border:'none',fontFamily:'inherit',cursor:'pointer',background:payslipMode==='period'?'var(--surface)':'transparent',color:payslipMode==='period'?BRASS:'var(--muted)',boxShadow:payslipMode==='period'?'0 2px 6px rgba(0,0,0,0.1)':'none'}}>Pay month</button>
                <button onClick={()=>setPayslipMode('custom')} style={{flex:1,textAlign:'center',padding:'9px 4px',borderRadius:'9px',fontWeight:800,fontSize:'11.5px',border:'none',fontFamily:'inherit',cursor:'pointer',background:payslipMode==='custom'?'var(--surface)':'transparent',color:payslipMode==='custom'?BRASS:'var(--muted)',boxShadow:payslipMode==='custom'?'0 2px 6px rgba(0,0,0,0.1)':'none'}}>Custom range</button>
                <button onClick={()=>setPayslipMode('financialYear')} style={{flex:1,textAlign:'center',padding:'9px 4px',borderRadius:'9px',fontWeight:800,fontSize:'11.5px',border:'none',fontFamily:'inherit',cursor:'pointer',background:payslipMode==='financialYear'?'var(--surface)':'transparent',color:payslipMode==='financialYear'?BRASS:'var(--muted)',boxShadow:payslipMode==='financialYear'?'0 2px 6px rgba(0,0,0,0.1)':'none'}}>Tax year</button>
              </div>

              <button role="checkbox" aria-checked={sanitiseNotes} onClick={()=>setSanitiseNotes(v=>!v)} style={{display:'flex',alignItems:'flex-start',gap:'10px',width:'100%',background:'var(--tint-red)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'12px 14px',marginBottom:'16px',textAlign:'left',fontFamily:'inherit',cursor:'pointer'}}>
                <div style={{width:'20px',height:'20px',borderRadius:'6px',border:`2px solid ${sanitiseNotes?'#dc2626':'#cbd5e1'}`,background:sanitiseNotes?'#dc2626':'var(--surface)',flexShrink:0,marginTop:'1px',display:'flex',alignItems:'center',justifyContent:'center'}}>
                  {sanitiseNotes&&<Ico n="check" s={12} c="#fff" w={3}/>}
                </div>
                <div>
                  <div style={{fontSize:'12px',fontWeight:800,color:'var(--text-red-deep)'}}>Sanitise notes</div>
                  <div style={{fontSize:'10.5px',color:'var(--text-red-deep)',marginTop:'2px',lineHeight:1.5}}>Recommended — shift notes may hold operationally sensitive detail.</div>
                </div>
              </button>

              {payslipMode==='period' ? (
                <>
                  <div style={{fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'8px'}}>Pay months</div>
                  <div style={{display:'flex',flexDirection:'column',gap:'7px',marginBottom:'6px'}}>
                    {periodChoices.map(p=>(
                      <div key={p.idx} onClick={()=>setPayslipPeriodIdx(p.idx)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 14px',borderRadius:'12px',border:p.idx===payslipPeriodIdx?`1.5px solid ${BRASS}`:'1.5px solid var(--border-2)',background:p.idx===payslipPeriodIdx?'var(--tint-brass)':'var(--surface)',cursor:'pointer'}}>
                        <div>
                          <div style={{fontWeight:800,fontSize:'12.5px',color:'var(--ink)'}}>{payLabel(p.month)}{p.idx===currPeriodIdx&&<span style={{fontSize:'9px',fontWeight:900,letterSpacing:'0.06em',textTransform:'uppercase',color:'#fff',background:BRASS,borderRadius:'999px',padding:'1px 6px',marginLeft:'7px'}}>Now</span>}</div>
                          <div style={{fontFamily:MONO,fontSize:'9.5px',color:'var(--quiet)',marginTop:'1px'}}>{fmtD(p.start)} – {fmtD(p.end)}</div>
                        </div>
                        <div style={{width:'18px',height:'18px',borderRadius:'50%',border:`2px solid ${p.idx===payslipPeriodIdx?BRASS:'#cbd5e1'}`,flexShrink:0,position:'relative'}}>
                          {p.idx===payslipPeriodIdx&&<div style={{position:'absolute',inset:'3px',background:BRASS,borderRadius:'50%'}}/>}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : payslipMode==='custom' ? (
                <>
                  <div style={{fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'8px'}}>Custom range</div>
                  <div style={{display:'flex',gap:'10px',marginBottom:'6px'}}>
                    <div style={{flex:1}}>
                      <label style={{display:'block',fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'6px'}}>Start</label>
                      <button type="button" onClick={()=>openCustomDatePicker(payslipStart||todayStr, v=>setPayslipStart(v), 'Select the start date')} style={{width:'100%',boxSizing:'border-box',background:'var(--surface-2)',border:'1.5px solid var(--border)',borderRadius:'11px',padding:'11px 12px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',color:'var(--ink)',textAlign:'left',cursor:'pointer'}}>{payslipStart ? new Date(payslipStart+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}) : 'Choose'}</button>
                    </div>
                    <div style={{flex:1}}>
                      <label style={{display:'block',fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'6px'}}>End</label>
                      <button type="button" onClick={()=>openCustomDatePicker(payslipEnd||todayStr, v=>setPayslipEnd(v), 'Select the end date')} style={{width:'100%',boxSizing:'border-box',background:'var(--surface-2)',border:'1.5px solid var(--border)',borderRadius:'11px',padding:'11px 12px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',color:'var(--ink)',textAlign:'left',cursor:'pointer'}}>{payslipEnd ? new Date(payslipEnd+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}) : 'Choose'}</button>
                    </div>
                  </div>
                  {payslipStart&&payslipEnd&&!rangeValid&&<div style={{fontSize:'10.5px',color:'var(--text-red-deep)',fontWeight:700,marginTop:'6px'}}>End date must be on or after the start date.</div>}
                </>
              ) : (
                <>
                  <div style={{fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'8px'}}>Tax year</div>
                  <div style={{display:'flex',flexDirection:'column',gap:'7px',marginBottom:'6px'}}>
                    {[CURRENT_FY_YEAR, ...yearsWithData].map(y=>{
                      const yPeriods = generateFYPeriods(y);
                      const isCurrent = y===CURRENT_FY_YEAR;
                      return (
                        <div key={y} onClick={()=>setPayslipFYYear(y)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 14px',borderRadius:'12px',border:y===payslipFYYear?`1.5px solid ${BRASS}`:'1.5px solid var(--border-2)',background:y===payslipFYYear?'var(--tint-brass)':'var(--surface)',cursor:'pointer'}}>
                          <div>
                            <div style={{fontWeight:800,fontSize:'12.5px',color:'var(--ink)'}}>{y}/{(y+1).toString().slice(-2)}{isCurrent&&<span style={{fontSize:'9px',fontWeight:900,letterSpacing:'0.06em',textTransform:'uppercase',color:'#fff',background:BRASS,borderRadius:'999px',padding:'1px 6px',marginLeft:'7px'}}>Now</span>}</div>
                            <div style={{fontSize:'10px',color:'var(--quiet)',marginTop:'1px'}}>{yPeriods[0].month} – {yPeriods[11].month}{!isCurrent&&exportFormat==='pdf'&&' · gross only, no tax/NI'}</div>
                          </div>
                          <div style={{width:'18px',height:'18px',borderRadius:'50%',border:`2px solid ${y===payslipFYYear?BRASS:'#cbd5e1'}`,flexShrink:0,position:'relative'}}>
                            {y===payslipFYYear&&<div style={{position:'absolute',inset:'3px',background:BRASS,borderRadius:'50%'}}/>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              <div style={{background:'var(--tint-blue)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'11px 14px',margin:'16px 0',fontSize:'12px',color:'var(--text-blue-deep)',fontWeight:700,textAlign:'center'}}>
                {payslipMode==='period'
                  ? (payslipPeriodIdx!=null ? `${fmtD(PAY_PERIODS[payslipPeriodIdx].start)} – ${fmtD(PAY_PERIODS[payslipPeriodIdx].end)}` : 'Pick a pay month')
                  : payslipMode==='financialYear'
                    ? (payslipFYYear!=null ? `${generateFYPeriods(payslipFYYear)[0].month} – ${generateFYPeriods(payslipFYYear)[11].month}` : 'Pick a tax year')
                    : (rangeValid ? `${fmtD(payslipStart)} – ${fmtD(payslipEnd)}` : 'Pick a valid start and end date')}
              </div>

              <button onClick={handleGenerateExport} disabled={!canGenerate} style={{width:'100%',background:BRASS,opacity:canGenerate?1:0.45,color:'#fff',border:'none',borderRadius:'12px',padding:'14px',fontWeight:900,fontSize:'13px',cursor:canGenerate?'pointer':'not-allowed',fontFamily:'inherit'}}>{exportFormat==='csv' ? 'Export Spreadsheet' : payslipMode==='financialYear'&&payslipFYYear!=null&&payslipFYYear!==CURRENT_FY_YEAR ? 'View Year Summary' : 'Create PDF'}</button>
              <div style={{display:'flex',gap:'6px',marginTop:'4px'}}>
                <button onClick={()=>setExportFormat(null)} style={{flex:1,background:'none',border:'none',padding:'12px',fontWeight:700,fontSize:'13px',color:'var(--muted)',cursor:'pointer',fontFamily:'inherit'}}>‹ Back</button>
                <button onClick={()=>setPayslipModalOpen(false)} style={{flex:1,background:'none',border:'none',padding:'12px',fontWeight:700,fontSize:'13px',color:'var(--muted)',cursor:'pointer',fontFamily:'inherit'}}>Cancel</button>
              </div>
              </>
              )}
            </div>
          </div>
        );
      })()}

      {statement&&<AnnualStatement {...statement} settings={settings} calcEntry={calcEntry} todayStr={todayStr} addToast={addToast} onClose={()=>setStatement(null)}/>}

      {/* Payslip preview / print document */}
      {payslipPreview&&(()=>{
        const d = payslipPreview.data;
        const hasOT = d.rateHrs.hours133>0 || d.rateHrs.hours150>0 || d.rateHrs.hours200>0;
        const hasPA = d.paCounts.PA1>0 || d.paCounts.PA2>0 || d.paCounts.PA3>0;
        // Hardcoded light literals throughout this preview/print doc, not
        // theme CSS variables — someone printing this to hand over or file
        // wants a plain light page regardless of whether they've got the
        // app itself in dark mode, same call already made (correctly) for
        // the Tax & 100K+ Calculator's print view below. The on-screen
        // preview matches what actually prints for exactly that reason —
        // no surprise between what you see and what comes out on paper.
        const rowStyle = {padding:'7px 0',borderBottom:'1px solid #f1f5f9'};
        const thStyle = {textAlign:'left',fontSize:'9px',fontWeight:900,color:'#78849b',textTransform:'uppercase',letterSpacing:'0.8px',padding:'4px 0',borderBottom:'1px solid #f1f5f9'};
        const sectionTitle = {fontSize:'10.5px',fontWeight:900,color:'#64748b',textTransform:'uppercase',letterSpacing:'1.2px',margin:'20px 0 8px',paddingTop:'14px',borderTop:'1px solid #f1f5f9'};
        return (
          createPortal(<div className="payslip-print-area print-root" style={{position:'fixed',inset:0,background:'#e2e8f0',zIndex:70,overflowY:'auto',overscrollBehavior:'contain',padding:'16px',paddingTop:'calc(16px + env(safe-area-inset-top))'}}>
            <div className="no-print" style={{display:'flex',gap:'8px',marginBottom:'14px',maxWidth:'560px',margin:'0 auto 14px'}}>
              <button onClick={()=>window.print()} style={{flex:1,background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'12px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'7px'}}><Ico n="dl" s={14} c="#fff"/> Print or save as PDF</button>
              <button onClick={()=>setPayslipPreview(null)} style={{background:'#ffffff',color:'#64748b',border:'1px solid #e2e8f0',borderRadius:'11px',padding:'12px 18px',fontWeight:900,fontSize:'12px',cursor:'pointer',fontFamily:'inherit'}}>Close</button>
            </div>

            <div className="payslip-print-doc" style={{fontFamily:PRINT_BODY,letterSpacing:'normal',maxWidth:'560px',margin:'0 auto',background:'#ffffff',borderRadius:'6px',boxShadow:'0 4px 24px rgba(0,0,0,0.12)',overflow:'hidden'}}>
              <div style={{background:'#0f2744',color:'#fff',padding:'26px 26px 20px'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'18px'}}>
                  <div>
                    <div style={{fontSize:'10px',fontWeight:900,color:'#93c5fd',textTransform:'uppercase',letterSpacing:'0.06em'}}>Overtime &amp; Shift Tracker</div>
                    <div style={{fontSize:'19px',fontWeight:900,marginTop:'3px',letterSpacing:'-0.3px'}}>Overtime Summary</div>
                    <div style={{fontSize:'10px',color:'#7c93b3',marginTop:'2px'}}>Personal record — not an official payslip</div>
                  </div>
                  <div style={{fontSize:'9.5px',color:'#93c5fd',textAlign:'right',lineHeight:1.5,flexShrink:0}}>
                    Generated {new Date().toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})}<br/>at {new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}
                  </div>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'16px'}}>
                  <div>
                    <div style={{fontSize:'10px',fontWeight:900,color:'#93c5fd',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'3px'}}>Rank / Pay Point</div>
                    <div style={{fontWeight:800,fontSize:'13px'}}>{settings.rank||'—'}, {settings.service||'—'}</div>
                  </div>
                  <div>
                    <div style={{fontSize:'10px',fontWeight:900,color:'#93c5fd',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'3px'}}>Period</div>
                    <div style={{fontFamily:PRINT_NUM,fontWeight:600,fontSize:'12.5px'}}>{payslipPreview.rangeLabel || `${fmtD(payslipPreview.start)} – ${fmtD(payslipPreview.end)}`}</div>
                  </div>
                </div>
              </div>

              <div style={{padding:'22px 26px 10px'}}>
                {d.clippedFrom&&<div style={{background:'#eff6ff',border:'1px solid #f1f5f9',borderRadius:'13px',padding:'11px 14px',marginBottom:'14px',fontSize:'11px',color:'#1e40af',lineHeight:1.5}}>The pay year starts with April pay (shifts from {fmtD(d.clippedFrom)}), so this summary covers {fmtD(d.clippedFrom)} – {fmtD(payslipPreview.end)}, the part in this pay year.</div>}
                {d.rangeEntries.length===0 ? (
                  <div style={{textAlign:'center',padding:'30px 10px',color:'#78849b',fontSize:'13px',fontWeight:600}}>No shifts recorded in this range.</div>
                ) : (
                  <>
                    {hasOT&&(
                      <>
                        <div style={sectionTitle}>Overtime submitted</div>
                        <table style={{width:'100%',borderCollapse:'collapse',fontSize:'12.5px'}}>
                          <thead><tr><th style={thStyle}>Rate</th><th style={{...thStyle,textAlign:'right'}}>Hours</th><th style={{...thStyle,textAlign:'right'}}>Rate/hr</th><th style={{...thStyle,textAlign:'right'}}>Amount</th></tr></thead>
                          <tbody>
                            {d.rateHrs.hours133>0&&<tr><td style={{...rowStyle,fontWeight:700,color:'#64748b'}}>1.33×</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtHrs(d.rateHrs.hours133)}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtGBP(d.rateAmt.hours133/d.rateHrs.hours133)}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtGBP(d.rateAmt.hours133)}</td></tr>}
                            {d.rateHrs.hours150>0&&<tr><td style={{...rowStyle,fontWeight:700,color:'#64748b'}}>1.5×</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtHrs(d.rateHrs.hours150)}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtGBP(d.rateAmt.hours150/d.rateHrs.hours150)}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtGBP(d.rateAmt.hours150)}</td></tr>}
                            {d.rateHrs.hours200>0&&<tr><td style={{...rowStyle,fontWeight:700,color:'#64748b'}}>2×</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtHrs(d.rateHrs.hours200)}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtGBP(d.rateAmt.hours200/d.rateHrs.hours200)}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtGBP(d.rateAmt.hours200)}</td></tr>}
                          </tbody>
                        </table>
                      </>
                    )}

                    {hasPA&&(
                      <>
                        <div style={sectionTitle}>Protection Allowance</div>
                        <table style={{width:'100%',borderCollapse:'collapse',fontSize:'12.5px'}}>
                          <thead><tr><th style={thStyle}>Type</th><th style={{...thStyle,textAlign:'right'}}>Count</th><th style={{...thStyle,textAlign:'right'}}>Rate</th><th style={{...thStyle,textAlign:'right'}}>Amount</th></tr></thead>
                          <tbody>
                            {['PA1','PA2','PA3'].filter(k=>d.paCounts[k]>0).map(k=>(
                              <tr key={k}><td style={{...rowStyle,fontWeight:700,color:'#64748b'}}>{k}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{d.paCounts[k]}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtGBP(PA_RATES[k])}</td><td style={{...rowStyle,textAlign:'right',fontFamily:PRINT_NUM}}>{fmtGBP(PA_RATES[k]*d.paCounts[k])}</td></tr>
                            ))}
                          </tbody>
                        </table>
                      </>
                    )}

                    {d.toilBanked>0&&(
                      <>
                        <div style={sectionTitle}>TOIL banked</div>
                        <div style={{background:'#f5f3ff',border:'1px solid #f1f5f9',borderRadius:'13px',padding:'11px 14px',display:'flex',justifyContent:'space-between',alignItems:'center',fontSize:'11.5px',color:'#6d28d9'}}>
                          <span>Not included in the totals below</span>
                          <strong style={{fontFamily:PRINT_NUM,fontWeight:600}}>+{fmtHrs(d.toilBanked)}</strong>
                        </div>
                      </>
                    )}

                    {d.pensionForRange>0&&(
                      <>
                        <div style={sectionTitle}>Pension contribution</div>
                        <div style={{background:'#eff6ff',border:'1px solid #f1f5f9',borderRadius:'13px',padding:'11px 14px',marginBottom:'8px'}}>
                          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',fontSize:'11.5px',color:'#1e40af'}}>
                            <span>{(d.pensionRate*100).toFixed(2)}% of {fmtGBP(d.pensionablePayForRange)} pensionable pay</span>
                            <strong style={{fontFamily:PRINT_NUM,fontWeight:600}}>−{fmtGBP(d.pensionForRange)}</strong>
                          </div>
                          <div style={{fontSize:'9.5px',color:'#3b82f6',marginTop:'4px',lineHeight:1.5}}>Deducted from salary before tax — already reflected in the rate below. Not shown in the overtime total, since pension is never taken from overtime pay itself.</div>
                        </div>
                      </>
                    )}

                    <div style={{background:'#f8fafc',borderRadius:'12px',padding:'16px 18px',margin:'22px 0'}}>
                      <div style={{display:'flex',justifyContent:'space-between',padding:'5px 0',fontSize:'12.5px',fontWeight:800,color:'#0f172a'}}><span>Gross Overtime &amp; PA</span><span style={{fontFamily:PRINT_NUM,fontWeight:600}}>{fmtGBP(d.gross)}</span></div>
                      <div style={{display:'flex',justifyContent:'space-between',padding:'5px 0',fontSize:'12.5px',color:'#dc2626'}}><span>Est. Income Tax{d.bandName?` (${d.bandName})`:''}</span><span style={{fontFamily:PRINT_NUM}}>−{fmtGBP(d.tax)}</span></div>
                      <div style={{display:'flex',justifyContent:'space-between',padding:'5px 0',fontSize:'12.5px',color:'#dc2626'}}><span>Est. National Insurance</span><span style={{fontFamily:PRINT_NUM}}>−{fmtGBP(d.ni)}</span></div>
                      {d.sl>0.005&&<div style={{display:'flex',justifyContent:'space-between',padding:'5px 0',fontSize:'12.5px',color:'#dc2626'}}><span>Est. Student Loan</span><span style={{fontFamily:PRINT_NUM}}>−{fmtGBP(d.sl)}</span></div>}
                      <div style={{display:'flex',justifyContent:'space-between',padding:'10px 0 0',marginTop:'6px',borderTop:'1px solid #f1f5f9',fontSize:'16px',fontWeight:600,color:'#059669'}}><span>Estimated Net</span><span style={{fontFamily:PRINT_NUM}}>{fmtGBP(d.net)}</span></div>
                    </div>
                  </>
                )}
              </div>

              <div style={{fontSize:'9.5px',color:'#78849b',lineHeight:1.6,padding:'16px 26px 26px',borderTop:'1px solid #f1f5f9',marginTop:'6px'}}>
                <strong style={{color:'#64748b'}}>A note on these figures.</strong> This summary is generated from what you've logged in the app, for your own reference — it isn't an official payslip. Tax and National Insurance are worked out the way payroll does: tax code 1257L month by month, and NI on each month's pay. A different tax code or other deductions on your payslip will make a difference, so check against it if the figures matter to you.
              </div>
            </div>
          </div>, document.body)
        );
      })()}

      {/* Financial Years — full-screen archived-year detail, entries grouped by pay period */}
      {fySummaryYear!=null&&(()=>{
        const y = computeArchivedYear(fySummaryYear);
        const label = `${fySummaryYear}/${(fySummaryYear+1).toString().slice(-2)}`;
        // This same tree renders both the normal (themed) archive-browsing
        // screen and, once Print is tapped, the print/PDF output — only
        // fySummaryPrintMode's classes and disabled interactions used to
        // change between them, not the colours, so printing in dark mode
        // produced a page still styled with dark-mode CSS variables. c()
        // swaps to a hardcoded light literal only in print mode; normal
        // browsing keeps the app's own theme untouched.
        const c = (light, themed) => fySummaryPrintMode ? light : themed;
        return (
          <div className={fySummaryPrintMode?'payslip-print-area':''} style={{...(fySummaryPrintMode?{fontFamily:PRINT_BODY,letterSpacing:'normal'}:null),position:'absolute',inset:0,background:c('#f8fafc','var(--surface-2)'),zIndex:65,overflowY:'auto',overscrollBehavior:'contain',paddingTop:'env(safe-area-inset-top)'}}>
            <div className="no-print" style={{background:'var(--tint-amber-2)',padding:'8px',fontSize:'10px',fontWeight:800,color:'var(--text-amber-deep)',textAlign:'center'}}>Archived — {label} is read-only</div>
            {!fySummaryPrintMode&&(
              <div className="no-print" style={{display:'flex',gap:'8px',padding:'12px 12px 0'}}>
                <button onClick={()=>setFySummaryPrintMode(true)} style={{flex:1,background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'12px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}><Ico n="doc" s={13} c="#fff"/> PDF</button>
                <button onClick={()=>handleExportSpreadsheet(y.start, y.end, sanitiseNotes)} style={{flex:1,background:'var(--tint-green)',color:'var(--text-green-deep)',border:'none',borderRadius:'11px',padding:'12px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}><Ico n="table" s={13} c="#059669"/> Spreadsheet</button>
              </div>
            )}
            {fySummaryPrintMode&&(
              <div className="no-print" style={{padding:'12px 12px 0'}}>
                <button onClick={()=>window.print()} style={{width:'100%',background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'12px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'7px'}}><Ico n="dl" s={14} c="#fff"/> Print or save as PDF</button>
              </div>
            )}
            <div className={fySummaryPrintMode?'payslip-print-doc':''} style={{background:c('#0f2744','var(--navy)'),color:'#fff',padding:'16px',margin:fySummaryPrintMode?'12px':0,borderRadius:fySummaryPrintMode?'12px':0}}>
              <button className="no-print" onClick={()=>{ if(fySummaryPrintMode){ setFySummaryPrintMode(false); } else { setFySummaryYear(null); } }} aria-label="Back" style={{background:'rgba(255,255,255,0.12)',border:'none',borderRadius:'9px',width:'32px',height:'32px',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff',cursor:'pointer',marginBottom:'12px'}}><Ico n="back" s={16} c="#fff"/></button>
              <div style={{fontSize:'10px',fontWeight:900,color:'#93c5fd',textTransform:'uppercase',letterSpacing:'0.06em'}}>Tax year</div>
              <div style={{fontSize:'19px',fontWeight:900}}>{label}</div>
              <div style={{fontFamily:c(PRINT_NUM,MONO),fontSize:'9.5px',color:'#93c5fd',marginTop:'2px'}}>{fmtD(y.start)} – {fmtD(y.end)}</div>
              <div style={{background:c('#1e3a5f','rgba(255,255,255,0.08)'),borderRadius:'14px',padding:'14px',display:'flex',marginTop:'12px'}}>
                <div style={{flex:1,textAlign:'center'}}>
                  <div style={{fontSize:'10px',fontWeight:900,color:'#93c5fd',textTransform:'uppercase',letterSpacing:'0.06em'}}>Shifts Logged</div>
                  <div style={{fontSize:'20px',fontWeight:900}}>{y.totalShifts}</div>
                </div>
                <div style={{width:'1px',background:'rgba(255,255,255,0.15)'}}/>
                <div style={{flex:1,textAlign:'center'}}>
                  <div style={{fontSize:'10px',fontWeight:900,color:'#93c5fd',textTransform:'uppercase',letterSpacing:'0.06em'}}>Gross</div>
                  <div style={{fontFamily:c(PRINT_NUM,MONO),fontSize:'18px',fontWeight:600}}>{fmtGBP(y.totalGross)}</div>
                </div>
                <div style={{width:'1px',background:'rgba(255,255,255,0.15)'}}/>
                <div style={{flex:1,textAlign:'center'}}>
                  <div style={{fontSize:'10px',fontWeight:900,color:'#86efac',textTransform:'uppercase',letterSpacing:'0.06em'}}>Net</div>
                  <div style={{fontFamily:c(PRINT_NUM,MONO),fontSize:'18px',fontWeight:600,color:'#86efac'}}>{fmtGBP(y.totalNet)}</div>
                </div>
              </div>
            </div>

            <div style={{padding:'14px',paddingBottom:'40px'}}>
              <div style={{background:c('#eff6ff','var(--tint-blue)'),border:`1px solid ${c('#f1f5f9','var(--border-2)')}`,borderRadius:'13px',padding:'10px 12px',marginBottom:'12px',fontSize:'10.5px',color:c('#1e40af','var(--text-blue-deep)'),lineHeight:1.5}}>{fySummaryPrintMode ? 'Overtime and PA by pay month, with take-home worked out the way payroll does.' : 'Tap a pay month to see its shifts. This is a read-only record of overtime and PA, with take-home worked out the way payroll does.'}</div>

              {y.periods.length===0 ? (
                <div style={{textAlign:'center',padding:'30px 10px',color:c('#78849b','var(--quiet)'),fontSize:'13px',fontWeight:600}}>No shifts logged in this year.</div>
              ) : [...y.periods].reverse().map(p=>{
                const expanded = fySummaryPrintMode || archiveExpandedPeriod===p.short+fySummaryYear;
                return (
                  <div key={p.short} style={{background:c('#ffffff','var(--surface)'),borderRadius:'14px',padding:'13px',border:`1px solid ${c('#f1f5f9','var(--border-2)')}`,marginBottom:'9px'}}>
                    <button disabled={fySummaryPrintMode} onClick={()=>setArchiveExpandedPeriod(expanded?null:p.short+fySummaryYear)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',width:'100%',background:'none',border:'none',padding:0,textAlign:'left',fontFamily:'inherit',cursor:fySummaryPrintMode?'default':'pointer'}}>
                      <div>
                        <div style={{fontWeight:900,fontSize:'13px',color:c('#0f172a','var(--ink)')}}>{payLabel(p.month)}</div>
                        <div style={{fontFamily:c(PRINT_NUM,MONO),fontSize:'9.5px',color:c('#78849b','var(--quiet)'),marginTop:'1px'}}>{fmtD(p.start)} – {fmtD(p.end)} · {p.entries.length} shift{p.entries.length===1?'':'s'}</div>
                      </div>
                      <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
                        <div style={{textAlign:'right'}}>
                          <div style={{fontFamily:c(PRINT_NUM,MONO),fontWeight:600,fontSize:'12.5px',color:c('#1e3a5f','var(--text-navy)')}}>{fmtGBP(p.gross)}</div>
                          <div style={{fontFamily:c(PRINT_NUM,MONO),fontWeight:600,fontSize:'10.5px',color:c('#059669','#059669')}}>{fmtGBP(p.net)} net</div>
                        </div>
                        {!fySummaryPrintMode&&<Ico n={expanded?'cU':'cD'} s={14} c="#94a3b8"/>}
                      </div>
                    </button>
                    {expanded&&(
                      <div>
                        {p.entries.map(e=>(
                          <div key={e.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'10px 0',borderTop:`1px solid ${c('#f1f5f9','var(--border-2)')}`,marginTop:'9px'}}>
                            <div>
                              <div style={{fontWeight:800,fontSize:'11.5px',color:c('#0f172a','var(--ink)')}}>{longDay(e.date)}</div>
                              <div style={{fontSize:'10px',color:c('#78849b','var(--quiet)'),marginTop:'1px',textTransform:'uppercase'}}>{e.reason||'—'}</div>
                            </div>
                            <div style={{fontFamily:c(PRINT_NUM,MONO),fontWeight:600,fontSize:'11px',color:c('#1e3a5f','var(--text-navy)'),textAlign:'right'}}>{fmtGBP(e.gross)}{e.gross>0&&<div style={{fontSize:'9.5px',color:'#059669'}}>{fmtGBP(e.net)} net</div>}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Calendar View — empty-day tap confirmation, so a stray tap doesn't
          silently drop you into Log Overtime */}
      {confirmCreateDayMounted&&(
        <div onClick={()=>setConfirmCreateDay(null)} className={confirmCreateDay?'ov-in':'ov-out'} style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.4)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:60,padding:isWide?0:'16px'}}>
          <div ref={confirmCreateDayTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Log overtime for this day" onClick={e=>e.stopPropagation()} className={'alert-pop'+(confirmCreateDay?'':' pop-out')} style={{background:'var(--surface)',borderRadius:'20px',border:isWide?'none':'1px solid var(--border)',padding:'20px',width:'100%',maxWidth:isWide?'430px':'400px',boxSizing:'border-box',textAlign:'center',boxShadow:'0 24px 64px rgba(0,0,0,0.28)'}}>
            <div style={{fontWeight:900,fontSize:'16px',color:'var(--ink)',marginBottom:'6px'}}>Log overtime for {new Date(confirmCreateDayV+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'})}?</div>
            <div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',marginBottom:'18px'}}>Opens Log Overtime with this date filled in.</div>
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={()=>{ setForm({...blankForm,date:confirmCreateDayV}); setEditing(null); setTab('add'); setConfirmCreateDay(null); }} style={{flex:1,padding:'12px',background:BRASS,border:'none',borderRadius:'11px',fontWeight:800,fontSize:'13px',color:'#fff',cursor:'pointer',fontFamily:'inherit'}}>Log overtime</button>
              <button onClick={()=>setConfirmCreateDay(null)} style={{flex:1,padding:'12px',background:'transparent',border:'none',borderRadius:'11px',fontWeight:700,fontSize:'13px',color:'var(--muted)',cursor:'pointer',fontFamily:'inherit'}}>Not now</button>
            </div>
          </div>
        </div>
      )}

      {/* Calendar View — day detail popover */}
      {selectedCalDayMounted&&(
        <div onClick={()=>{ setSelectedCalDay(null); setConfirmDel(null); }} className={selectedCalDay?'ov-in':'ov-out'} style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.4)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',padding:isWide?0:'16px',zIndex:55}}>
          <div ref={selectedCalDayTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Day detail" onClick={e=>e.stopPropagation()} className={'alert-pop'+(selectedCalDay?'':' pop-out')} style={{overscrollBehavior:'contain',background:'var(--surface)',borderRadius:'20px',border:isWide?'none':'1px solid var(--border)',padding:isWide?'28px':'18px',width:'100%',maxWidth:isWide?'580px':'400px',maxHeight:isWide?'76%':'80%',overflowY:'auto',boxSizing:'border-box',boxShadow:'0 24px 64px rgba(0,0,0,0.28)'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'14px'}}>
              <div style={{fontWeight:900,fontSize:isWide?'20px':'16px',color:'var(--ink)'}}>{longDay(selectedCalDayV.ds)}</div>
              <button onClick={()=>{ setSelectedCalDay(null); setConfirmDel(null); }} aria-label="Close" style={{width:'28px',height:'28px',display:'flex',alignItems:'center',justifyContent:'center',background:'var(--chip-bg)',border:'none',borderRadius:'50%',cursor:'pointer',flexShrink:0}}><Ico n="x" s={14} c="var(--muted)"/></button>
            </div>
            {/* Read each shift fresh, so marking a claim submitted from here shows straight away. */}
            {selectedCalDayV.dEntries.map(x=>entries.find(y=>y.id===x.id)).filter(Boolean).map(e=>{
              const c = calcEntry(e);
              const eNet = entryNet(e);
              return (
                <div key={e.id} style={{background:'var(--surface-2)',borderRadius:'13px',padding:isWide?'17px':'13px',marginBottom:'8px'}}>
                  {/* The pop-up's title is already the date, so each shift here
                      leads with its reason in normal letters (matching the
                      Shifts view), then its tags and status. Delete is a
                      quieter icon set apart from Edit and still asks first. */}
                  <div style={{marginBottom:'8px'}}>
                    <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
                      <span style={{fontWeight:900,fontSize:isWide?'16px':'14.5px',color:'var(--ink)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{e.reason||'Shift'}</span>
                      {e.takeAs==='toil'&&<span style={{fontSize:'10px',fontWeight:800,padding:'2px 7px',borderRadius:'6px',background:'var(--tint-purple)',color:'var(--tag-purple)',flexShrink:0}}>TOIL</span>}
                      {e.takeAs==='mix'&&<span style={{fontSize:'10px',fontWeight:800,padding:'2px 7px',borderRadius:'6px',background:'var(--tint-purple)',color:'var(--tag-purple)',flexShrink:0}}>Mix</span>}
                      <span style={{flex:1}}/>
                      <Tooltip label="Edit shift"><button onClick={()=>{ setConfirmDel(null); setSelectedCalDay(null); startEdit(e); }} aria-label="Edit this shift" style={{background:'var(--chip-bg)',border:'none',borderRadius:'8px',padding:isWide?'10px':'8px',cursor:'pointer',display:'flex'}}><Ico n="edit" s={isWide?18:14} c="var(--muted)"/></button></Tooltip>
                      <Tooltip label="Delete shift"><button onClick={()=>setConfirmDel(confirmDel===e.id?null:e.id)} aria-label="Delete this shift" style={{marginLeft:'18px',background:confirmDel===e.id?'var(--tint-red)':'transparent',border:'none',borderRadius:'8px',padding:isWide?'10px':'8px',cursor:'pointer',display:'flex',transition:'all 0.15s'}}><Ico n="trash" s={isWide?18:14} c="#ef4444"/></button></Tooltip>
                    </div>
                    <div style={{display:'flex',flexWrap:'wrap',gap:'6px',alignItems:'center'}}>
                      {carmsBadge(e, isWide?11.5:10.5, true)}
                      {/* Grey record-only pill — shown only here in the calendar
                          day view, not in List View, CARMS/PA, or any export.
                          A shift with no claimable OT hours and no PA has
                          nothing to submit, so it gets a neutral label rather
                          than being folded into the submission-tracking system
                          at all. */}
                      {c.h1+c.h2+c.h3===0 && (!e.paRate || e.paRate==='None') && (
                        <div style={{display:'inline-block',fontSize:isWide?'14px':'11px',fontWeight:900,padding:'2px 7px',borderRadius:'7px',marginTop:'5px',background:'var(--border)',color:'var(--muted)',textTransform:'uppercase',letterSpacing:'0.5px'}}>ⓘ Record only</div>
                      )}
                      {(()=>{ const xp = crossPeriodInfo(e); return xp && (
                        <div style={{display:'inline-block',fontSize:isWide?'14px':'11px',fontWeight:900,padding:'2px 7px',borderRadius:'7px',marginTop:'5px',background:'var(--tint-indigo)',color:'var(--text-indigo-deep)',textTransform:'uppercase',letterSpacing:'0.5px'}}>↷ {xp.both?'Overtime & PA':xp.ot?'Overtime':'PA'} paid in {xp.label}</div>
                      ); })()}
                    </div>
                  </div>

                  {/* delete confirmation */}
                  {confirmDel===e.id&&(
                    <div style={{background:'var(--tint-red)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'11px 12px',marginBottom:'9px',display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px'}}>
                      <span style={{fontSize:isWide?'14px':'12px',fontWeight:700,color:'var(--text-red-deep)'}}>Delete this shift?</span>
                      <div style={{display:'flex',gap:'7px',flexShrink:0}}>
                        <button onClick={()=>setConfirmDel(null)} style={{background:'var(--surface)',border:'1px solid var(--border)',borderRadius:'8px',padding:isWide?'7px 15px':'5px 12px',fontSize:isWide?'13px':'11px',fontWeight:900,color:'var(--muted)',cursor:'pointer',fontFamily:'inherit'}}>Cancel</button>
                        <button onClick={()=>{ delEntry(e.id); if(selectedCalDayV.dEntries.length<=1) setSelectedCalDay(null); }} style={{background:'#dc2626',border:'none',borderRadius:'8px',padding:isWide?'7px 15px':'5px 12px',fontSize:isWide?'13px':'11px',fontWeight:900,color:'#fff',cursor:'pointer',fontFamily:'inherit'}}>Delete</button>
                      </div>
                    </div>
                  )}

                  {/* notes — sits directly under Reason, separated from the pay breakdown below.
                      Skipped entirely when there are no notes, so no empty labelled block appears. */}
                  {e.comments&&(
                    <div style={{borderTop:'1px solid var(--border-2)',paddingTop:'10px',marginBottom:'10px'}}>
                      <div style={{fontSize:isWide?'11px':'9px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'1px',marginBottom:'4px'}}>Notes</div>
                      <div style={{fontSize:isWide?'13px':'11px',fontStyle:'italic',color:'var(--ink)',borderLeft:'2px solid var(--border-2)',paddingLeft:'8px',whiteSpace:'pre-wrap',overflowWrap:'anywhere',lineHeight:1.5}}>{e.comments}</div>
                    </div>
                  )}

                  {/* pay breakdown — each line shows its own value, matching List View */}
                  <div style={{borderTop:'1px solid var(--border-2)',paddingTop:'10px'}}>
                    <div style={{display:'flex',flexDirection:'column',gap:'6px'}}>
                      {c.payH1>0&&(
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                          <span style={{fontSize:isWide?'13px':'11px',fontWeight:700,color:'var(--muted)'}}>{fmtHrs(c.payH1)} at 1.33× <span style={{color:'var(--quiet)'}}>· £{c.r.r133.toFixed(2)}/hr</span></span>
                          <span style={{fontSize:isWide?'14px':'12px',fontWeight:900,color:'var(--text-navy)'}}>£{c.ot1.toFixed(2)}</span>
                        </div>
                      )}
                      {c.payH2>0&&(
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                          <span style={{fontSize:isWide?'13px':'11px',fontWeight:700,color:'var(--muted)'}}>{fmtHrs(c.payH2)} at 1.5× <span style={{color:'var(--quiet)'}}>· £{c.r.r150.toFixed(2)}/hr</span></span>
                          <span style={{fontSize:isWide?'14px':'12px',fontWeight:900,color:'var(--text-navy)'}}>£{c.ot2.toFixed(2)}</span>
                        </div>
                      )}
                      {c.payH3>0&&(
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                          <span style={{fontSize:isWide?'13px':'11px',fontWeight:700,color:'var(--muted)'}}>{fmtHrs(c.payH3)} at 2× <span style={{color:'var(--quiet)'}}>· £{c.r.r200.toFixed(2)}/hr</span></span>
                          <span style={{fontSize:isWide?'14px':'12px',fontWeight:900,color:'var(--text-navy)'}}>£{c.ot3.toFixed(2)}</span>
                        </div>
                      )}
                      {c.toilH>0&&(
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                          <span style={{fontSize:isWide?'13px':'11px',fontWeight:700,color:'var(--tag-purple)'}}>{fmtHrs(c.toilH)} at {RATE_TIER_LABEL[c.otRateTier]}× · TOIL</span>
                          <span style={{fontFamily:MONO,fontSize:isWide?'13px':'11px',fontWeight:600,color:'var(--text-purple-deep)'}}>{fmtHrs(c.toilBanked)} banked</span>
                        </div>
                      )}
                      {e.paRate!=='None'&&(
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                          <span style={{fontSize:isWide?'13px':'11px',fontWeight:700,color:'#b45309'}}>{e.paRate}</span>
                          <span style={{fontSize:isWide?'14px':'12px',fontWeight:900,color:'var(--text-amber-deep)'}}>£{c.pa.toFixed(2)}</span>
                        </div>
                      )}
                    </div>
                    {c.gross<0.005&&c.toilBanked>0 ? (
                      // Taken wholly as TOIL: no pay to total up, so say so rather than
                      // ending the card on Gross £0.00 · Net £0.00.
                      <div style={{display:'flex',alignItems:'center',gap:'8px',background:'var(--tint-purple)',borderRadius:'10px',padding:'9px 11px',marginTop:'8px',fontSize:isWide?'12.5px':'11px',fontWeight:800,color:'var(--tag-purple)'}}>
                        <Ico n="clock" s={13} c="var(--tag-purple)" w={2.2}/>Taken as TOIL<span style={{marginLeft:'auto',fontWeight:700}}>no pay</span>
                      </div>
                    ) : (
                    <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'6px',borderTop:'1px solid var(--border-2)',paddingTop:'8px',marginTop:'8px'}}>
                      <div><div style={{fontSize:isWide?'11px':'9px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'1px'}}>Gross</div><div style={{fontWeight:900,fontSize:isWide?'16px':'13px',color:'var(--text-navy)'}}>{fmt(c.gross)}</div></div>
                      <div style={{textAlign:'right'}}><div style={{fontSize:isWide?'11px':'9px',fontWeight:900,color:'#059669',textTransform:'uppercase',letterSpacing:'1px'}}>Net</div><div style={{fontWeight:900,fontSize:isWide?'16px':'13px',color:'#059669'}}>{fmt(eNet)}</div></div>
                    </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Shared date picker overlay: the shift date, "Other date…" on Log
           Overtime's Mark as Submitted, and Awaits Submission's bulk mark.
           For a claim it opens on the shift's month with the shift day
           shaded; the claim only counts as submitted once a day is picked,
           so dismissing it changes nothing. */}
      {datePickerMounted&&(
        <div onClick={()=>{ setDatePickerFor(null); setBulkSubmitCheck(null); }} className={datePickerFor?'ov-in':'ov-out'} style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.4)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:60}}>
          {datePickerForV==='ot'
            ? renderDatePickerGrid(form.otSubmitted?(form.otSubmittedDate||''):'', v=>setForm(f=>({...f,otSubmittedDate:v,otSubmitted:true})), !datePickerFor, { min: form.date, max: todayStr, mark: form.date })
            : datePickerForV==='pa'
            ? renderDatePickerGrid(form.paSubmitted?(form.paSubmittedDate||''):'', v=>setForm(f=>({...f,paSubmittedDate:v,paSubmitted:true})), !datePickerFor, { min: form.date, max: todayStr, mark: form.date })
            : datePickerForV==='quick'
            ? (()=>{ const qe = entries.find(x=>x.id===quickSubmitV?.id); return renderDatePickerGrid('', v=>markQuickSubmitted(v), !datePickerFor, { min: qe?.date||'', max: todayStr, mark: qe?.date }); })()
            : datePickerForV==='custom'
            ? renderDatePickerGrid(customPickerRef.current?.value||todayStr, v=>customPickerRef.current?.onSelect(v), !datePickerFor)
            : datePickerForV==='toil'
            ? renderDatePickerGrid(toilTakenForm.date, v=>setToilTakenForm(f=>({...f,date:v})), !datePickerFor)
            : datePickerForV==='carmsBulk'
            ? (bulkSubmitCheck ? renderBulkSubmitCheck(!datePickerFor) : renderDatePickerGrid(todayStr, v=>{
                const oldest = entries.filter(e=>carmsSelected[e.id]).reduce((m,e)=>!m||e.date<m?e.date:m,'');
                const gapDays = oldest ? (new Date(v+'T12:00:00') - new Date(oldest+'T12:00:00'))/86400000 : 0;
                if (gapDays > 42) { setBulkSubmitCheck({ date:v, oldest }); return false; } bulkMarkCarmsSubmitted(v);
              }, !datePickerFor, { min: entries.filter(e=>carmsSelected[e.id]).reduce((m,e)=>e.date>m?e.date:m,''), max: todayStr }))
            : renderDatePickerGrid(form.date||todayStr, v=>setForm(f=>({...f,date:v})), !datePickerFor)}
        </div>
      )}

      {/* Log Overtime's nudge pulse (below) is meant to point a first-time
           user at the one thing this app is for — it's meaningless (and,
           left running forever, just naggy) once they've actually logged a
           shift, so it retires permanently the moment entries stops being
           empty rather than pulsing on every visit to every other tab for
           the life of the app. */}
      {(()=>{ const showAddNudge = entries.length===0; return (
      <nav ref={setNavEl} className="no-print app-nav tx-nav" style={{...S.nav, display:(isWide||gateStyle==='full')?'none':'flex'}}>
        <div className="nav-pill" style={{left:navPillRect.left+'px', width:navPillRect.width+'px'}}/>
        {NAV_TABS.map(t=>(
          <button key={t.id} ref={el=>navBtnRefs.current[t.id]=el} onClick={gateStyle && t.id!=='dashboard' ? ()=>addToast('Finish setting up first: rank, pay point and deductions','warn') : ()=>leaveEditThen(()=>{ setPayslipPreview(null); setFySummaryYear(null); setFySummaryPrintMode(false); if(t.id==='add' && formIsBlank(form) && !editing) { setForm({...blankForm,date:todayStr}); } if(t.id==='months'&&defaultBreakdownView==='list') { setExpanded(currPeriodIdx>=0?PAY_PERIODS[currPeriodIdx].month:null); } setTab(t.id); })} aria-current={tab===t.id?'page':undefined} style={{...S.nBtn(tab===t.id,t.id==='add'),position:'relative'}}>
            {t.id==='carms'&&carmsOutstanding.totalClaims>0&&(
              // zIndex: the active tab's icon is scaled (.nav-ico.active), and
              // that transform paints it over this earlier sibling otherwise.
              <div className="badge-pop" style={{position:'absolute',top:'2px',right:'calc(50% - 16px)',zIndex:2,background:'#dc2626',color:'#fff',fontSize:'8px',fontWeight:900,minWidth:'14px',height:'14px',padding:'0 3px',boxSizing:'border-box',borderRadius:'999px',boxShadow:'0 0 0 1.5px var(--surface)',display:'flex',alignItems:'center',justifyContent:'center'}}>{carmsOutstanding.totalClaims>99?'99+':carmsOutstanding.totalClaims}</div>
            )}
            {t.id==='add' ? (
              <span className={`nav-ico-add${showAddNudge&&tab!==t.id?' nav-add-pulse':''}`} style={{display:'flex'}}><Ico n={t.n} s={21} c="#10b981" w={2.5}/></span>
            ) : (
              <span className={`nav-ico${tab===t.id?' active':''}`} style={{display:'flex'}}><Ico n={t.n} s={18} c={tab===t.id?BRASS:'var(--quiet)'} w={tab===t.id?2.5:2}/></span>
            )}
            {/* the pulse is a "come tap this" nudge — it stops once you're
                actually on the tab it's pointing at, rather than nagging
                the whole time you're using it */}
            {/* Phones show the short label ("Awaits" rather than "Awaits
                Submission") so every item fits on one line; the desktop
                sidebar keeps the full name. */}
            <span style={S.nLbl} className={`nav-lbl${showAddNudge&&t.id==='add'&&tab!==t.id?' nav-add-pulse':''}`}>{t.short||t.lbl}</span>
          </button>
        ))}
      </nav>
      );})()}

      {/* ── wide-screen sidebar — replaces the bottom nav entirely above the
           960px breakpoint; reuses the exact same NAV_TABS array and the
           same tab-switching logic as the bottom nav, just presented as a
           persistent left column instead of a row of buttons. Fixed
           position, since S.wrap keeps its own scroll/height behavior
           unchanged rather than being restructured into a row layout. ── */}
      {isWide&&(
        <div className="no-print app-sidebar tx-side" style={{position:'fixed',top:0,left:0,bottom:0,width:'calc(230px + env(safe-area-inset-left, 0px))',paddingLeft:'env(safe-area-inset-left, 0px)',boxSizing:'border-box',zIndex:30,overflow:'hidden'}}>
          {/* Vibrancy material — a translucent, blurred navy over a soft
              glow tinted to whichever tab is active, rather than a flat
              fill. Nothing else sits behind this fixed column to blur (it's
              a permanent column, not an overlay over scrolling content), so
              the glow is what gives the blur something to actually work
              with — tying its colour to the active tab (the same brass/
              green wash the nav pill below already uses) is what keeps this
              from being pure decoration. THEME.sidebarGlow is null for
              Professional Light, which drops the glow entirely rather than
              tinting it — the flat, calmer look that theme is going for —
              and --sidebar-bg-rgb (not --navy-rgb) drives the vibrancy layer
              itself so a theme can give the sidebar its own colour while its
              statement cards elsewhere stay on --navy. */}
          <div style={{position:'absolute',inset:0,background:tab==='add'?'radial-gradient(circle at 28% 15%,rgba(16,185,129,0.55),transparent 65%)':(THEME.sidebarGlow?`radial-gradient(circle at 28% 15%,${THEME.sidebarGlow},transparent 65%)`:'transparent'),transition:'background 0.4s ease',pointerEvents:'none'}}/>
          <div style={{position:'absolute',inset:0,background:'rgba(var(--sidebar-bg-rgb),0.86)',backdropFilter:'blur(22px) saturate(1.5)',WebkitBackdropFilter:'blur(22px) saturate(1.5)',pointerEvents:'none'}}/>
          <div style={{position:'relative',zIndex:1,height:'100%',padding:'22px 16px',display:'flex',flexDirection:'column',boxSizing:'border-box'}}>
          {/* Today's date, in place of the logo — two compact lines so the
              header stays the same height as the icon it replaced and fits
              the fixed 230px column without wrapping awkwardly. */}
          {(()=>{
            const now = new Date();
            const dayName = now.toLocaleDateString('en-GB',{weekday:'long'});
            const dd = now.getDate();
            const monthName = now.toLocaleDateString('en-GB',{month:'long'});
            return (
              <div style={{textAlign:'center',padding:'0 8px 16px',borderBottom:`1px solid ${THEME.sidebarDivider}`,marginBottom:'16px'}}>
                <div style={{fontSize:'10px',fontWeight:900,color:THEME.sidebarText,textTransform:'uppercase',letterSpacing:'0.06em'}}>{dayName}</div>
                <div style={{fontSize:'15px',fontWeight:900,color:THEME.sidebarTextActive,marginTop:'2px',whiteSpace:'nowrap'}}>{dd} {monthName}</div>
              </div>
            );
          })()}
          {/* Log Overtime keeps its own permanent green branding (the CTA
              colour, matching the bottom nav) whether or not it's the
              active tab — so the active-pill itself needs a distinct dim
              green wash when tab==='add' rather than being hidden outright
              (opacity:0), which used to leave "selected" and "always
              highlighted" looking identical in this sidebar. Every other
              tab keeps the brass wash it always had. */}
          <SegSlider activeKey={tab} orientation="vertical" trackStyle={{display:gateStyle==='full'?'none':'flex',flexDirection:'column'}} indicatorStyle={{background:tab==='add'?'rgba(16,185,129,0.16)':THEME.sidebarPill,borderRadius:'11px'}}>
          {NAV_TABS.map(t=>{
            const isAdd = t.id==='add';
            const isActive = tab===t.id;
            return (
              <button key={t.id} data-seg-key={t.id} className="sidebar-nav-btn" aria-current={tab===t.id?'page':undefined} onClick={gateStyle && t.id!=='dashboard' ? ()=>addToast('Finish setting up first: rank, pay point and deductions','warn') : ()=>leaveEditThen(()=>{ setPayslipPreview(null); setFySummaryYear(null); setFySummaryPrintMode(false); if(t.id==='add' && formIsBlank(form) && !editing) { setForm({...blankForm,date:todayStr}); } if(t.id==='months'&&defaultBreakdownView==='list') { setExpanded(currPeriodIdx>=0?PAY_PERIODS[currPeriodIdx].month:null); } setTab(t.id); })} style={{position:'relative',zIndex:1,display:'flex',alignItems:'center',gap:'12px',padding:'12px 12px',borderRadius:'11px',background:'var(--sidebar-hover-bg, transparent)',color:isAdd?'#10b981':(isActive?THEME.sidebarTextActive:THEME.sidebarText),fontWeight:700,fontSize:'14.5px',fontFamily:'inherit',border:'none',cursor:'pointer',marginBottom:'3px',textAlign:'left'}}>
                {isAdd ? (
                  <span className={(entries.length===0&&!isActive)?'nav-add-pulse':''} style={{display:'flex'}}><Ico n={t.n} s={20} c="#10b981" w={2.5}/></span>
                ) : (
                  <Ico n={t.n} s={20} c={isActive?(THEME.navActiveIcon||THEME.brassLight):THEME.sidebarText} w={isActive?2.5:2}/>
                )}
                {/* stops nudging once you're actually on this tab, and
                    retires for good once a shift's ever been logged — see
                    the matching comment on the mobile bottom nav above */}
                {/* Sidebar labels inherit the button's 14.5px, but "Awaits
                    Submission" plus its badge doesn't fit this 230px column
                    on one line at that size — measured overflow, not a
                    guess (~32px over at 14.5px). Shrinking the font instead
                    only bought ~11.4px before it started spilling again, so
                    it wraps onto two lines ("Awaits" / "Submission") at the
                    same 14.5px as every other tab, rather than being the
                    one tab that reads smaller. */}
                <span className={(isAdd&&entries.length===0&&!isActive)?'nav-add-pulse':''} style={t.id==='carms'?{whiteSpace:'normal',lineHeight:1.25}:undefined}>{t.lbl}</span>
                {t.id==='carms'&&carmsOutstanding.totalClaims>0&&(
                  <span className="badge-pop" style={{marginLeft:'auto',background:'#dc2626',color:'#fff',fontSize:'10px',fontWeight:900,padding:'1px 7px',borderRadius:'10px',display:'inline-block'}}>{carmsOutstanding.totalClaims>99?'99+':carmsOutstanding.totalClaims}</span>
                )}
              </button>
            );
          })}
          </SegSlider>
          <SidebarThemes themeMode={themeMode} setTheme={setTheme} THEME={THEME}/>
          {session&&(
            // "Synced Xm ago" underneath is the one thing people actually
            // want from a sync button on a device that goes on/off signal
            // all shift — reassurance the data on screen isn't stale,
            // without having to press Sync just to check. Only markSynced
            // callers set lastSyncedAt, so this reflects any successful
            // sync (manual, background push, or realtime), not only a
            // press of this exact button.
            // Brass — matching the wayfinding accent used everywhere else
            // in this column — rather than the flat white-on-navy these
            // two buttons used to share with nothing else nearby. Themed via
            // THEME.sidebarBtnBg/Border/sidebarBtnSubtext + THEME.brassLight
            // rather than the literal brass rgba() this used to hardcode.
            <button onClick={handleManualSync} disabled={manualSyncing} style={{minHeight:'50px',boxSizing:'border-box',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:'2px',background:syncJustSucceeded?'rgba(5,150,105,0.35)':THEME.sidebarBtnBg,border:syncJustSucceeded?'1px solid transparent':`1px solid ${THEME.sidebarBtnBorder}`,borderRadius:'10px',padding:(lastSyncedAt||unsynced.length)?'9px 11px':'11px',fontSize:'12.5px',fontWeight:800,color:syncJustSucceeded?'#fff':THEME.brassLight,cursor:manualSyncing?'default':'pointer',fontFamily:'inherit',marginTop:'10px',transition:'background 0.3s'}}>
              <span style={{display:'flex',alignItems:'center',gap:'7px'}}>
                <span style={{display:'flex',animation:manualSyncing?'spin 0.8s linear infinite':'none'}}><Ico n={syncJustSucceeded?'check':'refresh'} s={14} c={syncJustSucceeded?'#fff':THEME.brassLight}/></span> {syncJustSucceeded?'Synced':'Sync'}
              </span>
              {!syncJustSucceeded&&!manualSyncing&&unsynced.length>0
                ? <span style={{fontSize:'10px',fontWeight:800,color:'#fbbf24'}}>{unsynced.length} change{unsynced.length!==1?'s':''} not synced</span>
                : lastSyncedAt&&<span style={{fontSize:'10px',fontWeight:600,color:syncJustSucceeded?'rgba(255,255,255,0.7)':THEME.sidebarBtnSubtext}}>Synced <RelTime ts={lastSyncedAt}/></span>}
            </button>
          )}
          {session&&(
            <button onClick={()=>setSignOutConfirmOpen(true)} style={{minHeight:'50px',boxSizing:'border-box',display:'flex',alignItems:'center',justifyContent:'center',gap:'7px',background:THEME.sidebarBtnBg,border:`1px solid ${THEME.sidebarBtnBorder}`,borderRadius:'10px',padding:'11px',fontSize:'12.5px',fontWeight:800,color:THEME.brassLight,cursor:'pointer',fontFamily:'inherit',marginTop:'10px'}}>
              <FireExitIcon size={14} color={THEME.brassLight}/> Sign Out
            </button>
          )}
          </div>
        </div>
      )}
    </div>
  );
}
