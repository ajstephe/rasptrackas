import { themeInSeason, SEASONAL_THEMES, SEASON_META, seasonUntil } from '../seasonal.js';
import { Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CURRENT_FY_YEAR, PAY_PERIODS, generateFYPeriods, localDateStr, getUKTaxYearStart } from '../lib/payPeriods.js';
import { payDateOf, grossForImportedNet, pensionOptedOut } from '../lib/payroll.js';
import { PAY_RATES } from '../lib/payRates.js';
import { deductionFor, deductionsFor, monthOrdinal, DEDUCTION_PRESETS, PRE_TAX_PRESETS } from '../lib/deductions.js';
import { slPlanOn, hasStudentLoan, slPlanLabel, thresholdsFor, monthlyThreshold, SL_PLANS } from '../lib/studentLoan.js';
import { taxCodeOn, LONDON_WEIGHTING, LONDON_ALLOWANCE } from '../lib/tax.js';
import { p45ForTaxYear } from '../lib/forceMove.js';
import { fmtGBP } from '../lib/format.js';
import { Ico, FireExitIcon } from './Icons.jsx';
import { PrivacyNotice } from './PrivacyNotice.jsx';
import { VersionLine } from './VersionLine.jsx';
import { TaxCodeEditor } from './TaxCodeEditor.jsx';
import { PayslipYtdEditor } from './PayslipYtdEditor.jsx';
import { ForceMoveEditor } from './ForceMoveEditor.jsx';
import { ExpectedPayslips } from './ExpectedPayslips.jsx';
import TaxWorkings from './TaxWorkings.jsx';
import { SegSlider } from './SegSlider.jsx';
import { AppSelect } from './AppSelect.jsx';
import { useMountTransition } from '../lib/useMountTransition.js';
import { useFocusTrap } from '../lib/useFocusTrap.js';
import { useEscapeToClose } from '../lib/useEscapeToClose.js';
import { useBackButtonCloses } from '../lib/useBackButtonCloses.js';

// Matches the mobile theme row's track side padding, so arrow stops line
// up the same way the row's two ends do.
const THEME_OPTIONS = [['system','Auto'],['light','Light'],['dark','Dark'],['heritage','Astin Marton'],['barista','Barista'],['festive','Festive'],['flagship','FlagCarrier'],['muji','Goji'],['arcade','Insert Coin'],['claret','Irons'],['corporate','JLewis'],['lucha','Lucha Libre'],['luftplane','Luftplane'],['miamidays','Miami Days'],['miami','Miami Nights'],['midnight','Midnight'],['tube','Mind the Gap'],['energy','Monzter'],['desktop90s','90s Desktop'],['professional','Pro']];

// ─── More.. (settings) tab ───────────────────────────────────────────────────
// Extracted verbatim from App.jsx's tab==='settings' block — no behaviour
// change. Five largely-independent accordion cards (Config/Rates, Tax
// Calculator, Archived Financial Years, Financial Reports & Export,
// Account & Data Management) that each pop out into a desktop modal via
// createPortal + modalBoxStyle, plus Sign Out / Help & thanks. Kept as one
// component rather than five separate files since every card's header
// closes its four siblings on open (they're mutually referential, not
// independent) — splitting further would just mean passing all five
// setters into each piece anyway.
export function TabSettings({
  isWide, S, MONO, BRASS,
  savedBadge, themeMode, setTheme, pillShadow,
  openCustomDatePicker, openDedRequest, setOpenDedRequest, setTab, addToast,
  configExpanded, setConfigExpanded, configShown, configSetupIncomplete,
  justCompletedSetup, setJustCompletedSetup,
  taxImpactExpanded, setTaxImpactExpanded, taxImpactCardRef,
  taxCalcActualDetailOpen, setTaxCalcActualDetailOpen,
  taxCalcForecastDetailOpen, setTaxCalcForecastDetailOpen,
  financialYearsExpanded, setFinancialYearsExpanded,
  exportDataExpanded, setExportDataExpanded,
  dataManagementExpanded, setDataManagementExpanded,
  settings, saveSett, taxView, entries, currPeriodIdx, payYear,
  setExportFormat, setPayslipMode, setPayslipPeriodIdx, setPayslipFYYear, setPayslipModalOpen,
  session, handleExport, pulseBackupBtn, setRestoreConfirmOpen, fileRef, handleImport,
  wipeConf, setWipeConf, handleWipe, wipingData,
  deleteAcctConf, setDeleteAcctConf, deleteAcctTyped, setDeleteAcctTyped, handleDeleteAccount, deletingAcct,
  changePwOpen, setChangePwOpen, newPw, setNewPw, newPw2, setNewPw2, handleChangePassword, changingPw, changePwError, setChangePwError,
  setSignOutConfirmOpen,
  contentWrapRef, modalBoxStyle,
  yearsWithData, setArchiveExpandedPeriod, setFySummaryPrintMode, setFySummaryYear,
  animClass='fi',
}) {
  const [privacyNoticeOpen, setPrivacyNoticeOpen] = useState(false);
  // Pay scales table in Config: just your own rank around your pay point
  // until "Show all pay scales" is tapped.
  const [showAllScales, setShowAllScales] = useState(false);
  const [importExpanded, setImportExpanded] = useState(false);   // Bulk input overtime card
  const [dedExpanded, setDedExpanded] = useState(false);         // Monthly deductions card
  const [dedDraft, setDedDraft] = useState(null);                // unsaved deduction edits
  const [dedSavedAt, setDedSavedAt] = useState(0);
  // More is a grouped list; each item opens on its own page on a phone, or
  // in the panel beside the list on a computer (where the first item is
  // open to start with). `page` is that item, or null for the list.
  const [page, setPageState] = useState(() => {
    // Another screen can ask for a page (Home's "Add your P45" opens Year to date & P45).
    let asked = null; try { asked = sessionStorage.getItem('more.openPage'); sessionStorage.removeItem('more.openPage'); } catch (_) {}
    return asked || null;
  });
  // Which open/closed flag each page uses for its section's contents.
  const PAGE_FLAGS = {
    pay:[configExpanded,setConfigExpanded], taxcode:[configExpanded,setConfigExpanded], ytd:[configExpanded,setConfigExpanded], rates:[configExpanded,setConfigExpanded],
    deductions:[dedExpanded,setDedExpanded], import:[importExpanded,setImportExpanded], taxcalc:[taxImpactExpanded,setTaxImpactExpanded],
    archive:[financialYearsExpanded,setFinancialYearsExpanded], export:[exportDataExpanded,setExportDataExpanded], account:[dataManagementExpanded,setDataManagementExpanded],
  };
  const setPage = next => {
    const want = PAGE_FLAGS[next]?.[1];
    [setConfigExpanded,setDedExpanded,setImportExpanded,setTaxImpactExpanded,setFinancialYearsExpanded,setExportDataExpanded,setDataManagementExpanded]
      .forEach(f => f(f===want));
    setPageState(next);
  };
  // Opened from elsewhere (Home's tax gauge, setup's "add deductions"):
  // show that section's page.
  useEffect(()=>{ if (taxImpactExpanded && page!=='taxcalc') setPageState('taxcalc'); },[taxImpactExpanded]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{ if (dedExpanded && page!=='deductions') setPageState('deductions'); },[dedExpanded]); // eslint-disable-line react-hooks/exhaustive-deps
  // A computer always has something open beside the list; a phone going
  // wide keeps its page, and one going narrow goes back to the list.
  // An open page keeps its section open (some close themselves on Save).
  useEffect(()=>{ if (page) { const f = PAGE_FLAGS[page]; if (f && !f[0]) f[1](true); } },[page, PAGE_FLAGS[page]?.[0]]); // eslint-disable-line react-hooks/exhaustive-deps
  // Rank and pay point not set yet: that's the page to be on.
  useEffect(()=>{ if (configSetupIncomplete && page!=='pay') setPage('pay'); },[configSetupIncomplete]); // eslint-disable-line react-hooks/exhaustive-deps
  // A newly opened item starts at its top.
  // Computer: an item opens in place, under its row; the row then scrolls
  // to the top (just under the app's top bar) so the whole item reads from
  // its start.
  const rowRefs = useRef({});
  const firstKeyRef = useRef(null);
  // Side by side (headings left, the open item right) only when there's
  // room for both: a computer, foldable or tablet in desktop view that's
  // narrower than this gets the phone's list-then-page instead.
  const wrapRef = useRef(null);
  const [wrapW, setWrapW] = useState(0);
  useEffect(()=>{
    const el = wrapRef.current; if (!el) return;
    const m = () => setWrapW(el.getBoundingClientRect().width);
    m(); const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(m) : null; ro?.observe(el);
    return () => ro?.disconnect();
  },[]);
  // 560 so an unfolded Z Fold (about 670px wide in the browser) gets it too.
  const split = wrapW >= 560;
  // Tight side by side (foldables, desktop view on a tablet): the list drops
  // each row's value and subtitle, which the open item shows anyway.
  const compact = split && wrapW < 820;
  const paneRef = useRef(null);
  // The app scrolls inside <main>, not the window, so the sticky list and the
  // scroll-to-top below are measured against that.
  const [mainH, setMainH] = useState(0);
  const [wrapTop, setWrapTop] = useState(0);
  const [padB, setPadB] = useState(0);
  const [mainCH, setMainCH] = useState(0);
  useEffect(()=>{
    const w = wrapRef.current, m = w?.closest('main'); if (!m) return;
    const f = () => {
      const mr = m.getBoundingClientRect(), nav = document.querySelector('.app-nav');
      const navTop = nav && nav.offsetParent ? nav.getBoundingClientRect().top : Infinity;
      setMainH(Math.round(Math.min(mr.bottom, navTop) - mr.top));
      setWrapTop(Math.round(m.scrollTop + w.getBoundingClientRect().top - mr.top));
      // Spacing under the columns (page padding), so the two fit exactly.
      let pad = 0; for (let e = w.parentElement; e && e !== m.parentElement; e = e.parentElement) pad += parseFloat(getComputedStyle(e).paddingBottom) || 0;
      setPadB(Math.round(pad)); setMainCH(m.clientHeight);
    };
    f(); const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(f) : null; ro?.observe(m); ro?.observe(w); window.addEventListener('resize', f);
    return () => { ro?.disconnect(); window.removeEventListener('resize', f); };
  },[]);
  // On a computer the two columns fit the window and each scrolls on its
  // own, like a settings window: the headings never slide away and a picked
  // item always opens at its top. Room is left for the version line below.
  // Visible height (above any bottom tab bar), but never so tall that the page
  // itself would need to scroll.
  const fitH = Math.min(mainH - wrapTop - 8, mainCH - wrapTop - padB - 2);
  const panes = split && mainH > 0 && fitH >= 300;
  const paneH = panes ? fitH : 0;
  // A newly picked item starts at its top: if the page is scrolled past the
  // top of the two columns, it goes back up to them.
  useEffect(()=>{
    if (!split || !page || panes) return;
    const w = wrapRef.current, m = w?.closest('main'); if (!w || !m) return;
    const top = m.scrollTop + w.getBoundingClientRect().top - m.getBoundingClientRect().top - 12;
    if (m.scrollTop > top + 1) m.scrollTo({ top: Math.max(0, top), behavior:'smooth' });
  },[page, split]); // eslint-disable-line react-hooks/exhaustive-deps
  // Side by side always has something open on the right.
  useEffect(()=>{ if (split && !page && firstKeyRef.current) setPage(firstKeyRef.current); },[split, page]); // eslint-disable-line react-hooks/exhaustive-deps
  // Phone: back (gesture or button) returns to the list.
  useBackButtonCloses(!split && !!page, () => setPage(null));
  useEscapeToClose(!split && !!page, () => setPage(null));
  // Arriving from setup's "Yes, add them": open Monthly deductions and
  // bring it into view.
  const dedCardRef = useRef(null);
  // Remembers the card was opened by first-time setup, so Save heads Home.
  const dedFromSetup = useRef(false);
  useEffect(()=>{
    if (!openDedRequest) return;
    setOpenDedRequest(false);
    dedFromSetup.current = true;
    setDedExpanded(true);
    const t = setTimeout(()=>dedCardRef.current?.scrollIntoView({ behavior:'smooth', block:'start' }), 250);
    return ()=>clearTimeout(t);
  }, [openDedRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{ if (!dedSavedAt) return; const t=setTimeout(()=>setDedSavedAt(0),3000); return ()=>clearTimeout(t); },[dedSavedAt]);
  // "Overtime already paid this tax year" form (Config card)
  const [impOpen, setImpOpen] = useState(false);
  const [impAmount, setImpAmount] = useState('');
  const [impBasis, setImpBasis] = useState('gross');
  const [impUpTo, setImpUpTo] = useState('');
  // A change of rank or pay point once you're set up: held here until you
  // say when it took effect, so earlier shifts and paydays keep the rates
  // they were actually paid at (see payPointOn in lib/payRates.js).
  const [pendingPay, setPendingPay] = useState(null); // { rank, service }
  const [pendingFrom, setPendingFrom] = useState(localDateStr());
  const setUp = !!(settings.rank && settings.service);
  const payHistoryOf = s => (Array.isArray(s.payHistory) && s.payHistory.length) ? s.payHistory : [{ from:'', rank:s.rank, service:s.service }];
  const confirmPayChange = (asCorrection) => {
    if (!pendingPay?.service) return;
    if (asCorrection) {
      // A correction: this was always the right pay point.
      const { payHistory, ...rest } = settings;
      const hist = payHistoryOf(settings);
      const fixed = hist.length>1 ? hist.slice(0,-1).concat([{ ...hist[hist.length-1], rank:pendingPay.rank, service:pendingPay.service }]) : null;
      saveSett(fixed ? { ...rest, rank:pendingPay.rank, service:pendingPay.service, payHistory:fixed } : { ...rest, rank:pendingPay.rank, service:pendingPay.service });
    } else {
      const from = pendingFrom || localDateStr();
      const hist = payHistoryOf(settings).filter(x => (x.from||'') < from);
      const base = hist.length ? hist : [{ from:'', rank:settings.rank, service:settings.service }];
      const payHistory = [...base, { from, rank:pendingPay.rank, service:pendingPay.service }];
      // The pay point shown everywhere is the latest one.
      const latest = [...payHistory].sort((a,b)=>(a.from||'').localeCompare(b.from||'')).pop();
      saveSett({ ...settings, rank:latest.rank, service:latest.service, payHistory });
    }
    setPendingPay(null); setPendingFrom(localDateStr());
  };
  const undoLastPayChange = () => {
    const hist = payHistoryOf(settings);
    if (hist.length<2) return;
    const kept = hist.slice(0,-1);
    const latest = kept[kept.length-1];
    const { payHistory, ...rest } = settings;
    saveSett(kept.length>1 ? { ...rest, rank:latest.rank, service:latest.service, payHistory:kept } : { ...rest, rank:latest.rank, service:latest.service });
  };
  // Mirrored exit for the two destructive confirm cards below (Wipe All
  // Data, Delete Account) — same useMountTransition trick as App.jsx's
  // overlays: cancelling one of these used to hard-cut it away instantly
  // despite it popping in with .alert-pop; these are arguably the two
  // highest-stakes confirmations in the whole app, so it's worth them
  // settling back down rather than just vanishing. Called unconditionally
  // here at the top rather than inside the accordion's own IIFE further
  // down, so hook order never depends on what that render happens to do.
  const wipeMounted = useMountTransition(wipeConf, 220);
  const deleteAcctMounted = useMountTransition(deleteAcctConf, 220);
  const changePwMounted = useMountTransition(changePwOpen, 220);

  // The Tax & 100K+ Calculator card below lives inside a
  // settings.rank&&settings.service&&(()=>{...})() IIFE — conditionally
  // invoked, so any hook declared inside it would violate the Rules of
  // Hooks the moment that condition is ever false on some render (the
  // same reasoning already documented above for the five modal-mount
  // hooks). Declared here, unconditionally, for that reason.
  const [taxPrintOpen, setTaxPrintOpen] = useState(false);
  // The print view opens over the tax pop-up: Escape and back close just the print view.
  const closeTaxPrint = useRef(() => setTaxPrintOpen(false)).current;
  useEscapeToClose(taxPrintOpen, closeTaxPrint, { top:true });
  useBackButtonCloses(taxPrintOpen, closeTaxPrint, { top:true });

  // Same mirrored-exit treatment for the five desktop popover cards below
  // (Config/Rates, Tax Calculator, Financial Years, Export, Account & Data
  // Management) and their shared backdrop — these still hard-cut on close
  // today. The "desktop popovers already get modal-pop" note by
  // accordion-in's own definition is about that accordion's entrance-only
  // asymmetry specifically; it was never a considered call for modal-pop
  // itself, so there's no reason left to leave this one unfixed.
  // While setup is incomplete the card always stays inline (see the
  // showInline/showModal split further down).
  // Each item opens on its own page (phone) or in the panel beside the
  // list (computer), so none of them pops out as a modal any more.
  const configModalOpen = false;
  const taxModalOpen = false;
  const fyModalOpen = false;
  const exportModalOpen = false;
  const dataModalOpen = false;
  const importModalOpen = false;
  const dedModalOpen = false;
  const configModalMounted = useMountTransition(configModalOpen, 220);
  const taxModalMounted = useMountTransition(taxModalOpen, 220);
  const fyModalMounted = useMountTransition(fyModalOpen, 220);
  const exportModalMounted = useMountTransition(exportModalOpen, 220);
  const dataModalMounted = useMountTransition(dataModalOpen, 220);
  const importModalMounted = useMountTransition(importModalOpen, 220);
  const dedModalMounted = useMountTransition(dedModalOpen, 220);
  const anyModalOpen = configModalOpen || taxModalOpen || fyModalOpen || exportModalOpen || dataModalOpen || importModalOpen || dedModalOpen;
  const anyModalMounted = configModalMounted || taxModalMounted || fyModalMounted || exportModalMounted || dataModalMounted || importModalMounted || dedModalMounted;
  // Focus management for the five popovers above (see useFocusTrap.js) —
  // the inline "are you sure" panels further down (Wipe Data, Delete
  // Account, Change Password) are deliberately left out of this: they're
  // non-modal expanding panels within an already-open card, same pattern
  // as Summary's inline delete confirm, not a screen-covering overlay of
  // their own — trapping Tab inside one nested inside an already-trapped
  // popover would fight that outer trap rather than layer with it.
  const configModalTrapRef = useRef(null); useFocusTrap(configModalOpen, configModalTrapRef);
  const taxModalTrapRef = useRef(null); useFocusTrap(taxModalOpen, taxModalTrapRef);
  const fyModalTrapRef = useRef(null); useFocusTrap(fyModalOpen, fyModalTrapRef);
  const exportModalTrapRef = useRef(null); useFocusTrap(exportModalOpen, exportModalTrapRef);
  const dataModalTrapRef = useRef(null); useFocusTrap(dataModalOpen, dataModalTrapRef);
  const importModalTrapRef = useRef(null); useFocusTrap(importModalOpen, importModalTrapRef);
  const dedModalTrapRef = useRef(null); useFocusTrap(dedModalOpen, dedModalTrapRef);
  // Each card's own cardHeader/cardBody depend on its *Expanded flag, which
  // flips false the instant the card closes — same render the mount stays
  // true for its 220ms exit tail. Without freezing the actual rendered
  // content here, the popover would go blank (cardBody turning false)
  // while it's still visibly scaling/fading out. Refs rather than another
  // useMountTransition-style hook since what needs freezing is the whole
  // JSX node, not a boolean.
  const configModalContentRef = useRef(null);
  const taxModalContentRef = useRef(null);
  const fyModalContentRef = useRef(null);
  const exportModalContentRef = useRef(null);
  const dataModalContentRef = useRef(null);
  const importModalContentRef = useRef(null);
  const dedModalContentRef = useRef(null);

  const themeIndicator = {background:BRASS,borderRadius:'9px',boxShadow:`0 4px 11px ${pillShadow}`};
  const themeOptions = THEME_OPTIONS.filter(([v])=>themeInSeason(v));
  // Seasonal themes sit in their own "Special" section, apart from the
  // everyday ones.
  const specialOptions = themeOptions.filter(([v])=>SEASONAL_THEMES[v]);
  const everydayOptions = themeOptions.filter(([v])=>!SEASONAL_THEMES[v]);
  const specialActive = !!SEASONAL_THEMES[themeMode];
  const secHead = txt => <div style={{fontSize:'10.5px',fontWeight:900,letterSpacing:'0.08em',textTransform:'uppercase',color:'var(--quiet)',margin:'2px 2px 6px'}}>{txt}</div>;
  // Slim rows, so several seasonal themes can sit here without crowding.
  const specialCards = specialOptions.length>0 && (
    <div style={{display:'flex',flexDirection:'column',border:'1px solid var(--border)',borderRadius:'12px',overflow:'hidden',background:'var(--surface-2)'}}>
      {specialOptions.map(([v,lbl],i)=>{ const m=SEASON_META[v]||{}, c=m.colors||['#64748b','#cbd5e1'], on=themeMode===v; return (
        <button key={v} type="button" aria-pressed={on} title={m.occasion?`${m.occasion} theme`:undefined} onClick={()=>setTheme(v)} className="tap-row" style={{display:'flex',alignItems:'center',gap:'11px',width:'100%',minHeight:'48px',padding:'10px 14px',border:'none',borderTop:i?'1px solid var(--border-2)':'none',cursor:'pointer',fontFamily:'inherit',textAlign:'left',background:on?'var(--tint-brass)':'transparent',color:'var(--ink)'}}>
          <span style={{width:'18px',height:'18px',borderRadius:'50%',flexShrink:0,background:`linear-gradient(135deg, ${c[0]} 50%, ${c[1]} 50%)`,boxShadow:'0 0 0 1px rgba(0,0,0,0.15)'}}/>
          <span style={{fontSize:'15px',fontWeight:on?900:800,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{lbl}</span>
          <span style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:'8px',flexShrink:0}}>
            <span style={{fontSize:'12.5px',fontWeight:600,color:'var(--quiet)'}}>{seasonUntil(v).replace(/^until/,'to')}</span>
            {on&&<Ico n="check" s={15} c="var(--accent)" w={3}/>}
          </span>
        </button>); })}
    </div>
  );
  const themeButtons = everydayOptions.map(([v,lbl])=>(
    <button key={v} data-seg-key={v} onClick={()=>setTheme(v)} style={{position:'relative',zIndex:1,flexShrink:0,whiteSpace:'nowrap',padding:'6px 12px',borderRadius:'9px',border:'none',fontFamily:'inherit',fontWeight:900,fontSize:'12px',cursor:'pointer',background:'transparent',color:themeMode===v?'#fff':'var(--muted)'}}>{lbl}</button>
  ));

  // ── The grouped list ──
  const curMonthLabel = PAY_PERIODS.find(p=>p.start<=localDateStr() && localDateStr()<=p.end)?.month;
  const hasPay = !!(settings.rank && settings.service);
  const dedTotal = curMonthLabel ? deductionsFor(settings, curMonthLabel).total : 0;
  const ytdSaved = settings.payslipYtd && PAY_PERIODS.some(p=>p.month===settings.payslipYtd.month) ? settings.payslipYtd : null;
  const p45 = p45ForTaxYear(settings, getUKTaxYearStart(localDateStr()));
  const themeLabel = (THEME_OPTIONS.find(([v])=>v===themeMode)||[])[1] || '';
  const ROW_GROUPS = [
    ['Your pay', [
      ['pay','Rank & pay point','user','var(--tint-blue)','#2563eb', settings.service || 'Not set'],
      ['deductions','Monthly deductions','cash','var(--tint-green)','#059669', dedTotal>0.005 ? fmtGBP(dedTotal) : (()=>{ const m = PAY_PERIODS.find(p=>p.start<=localDateStr() && localDateStr()<=p.end)?.month; const sl = slPlanOn(settings, m); return hasStudentLoan(sl) ? slPlanLabel(sl) : 'None'; })()],
      ...(hasPay ? [
        ['taxcode','Tax code','calc','var(--tint-amber)',BRASS, curMonthLabel ? taxCodeOn(settings, curMonthLabel).label.replace(' Emergency (Non Cumul.)',' M1') : ''],
        ['ytd','Year to date & P45','shield','var(--tint-amber)',BRASS, [ytdSaved ? ytdSaved.month.split(' ')[0].slice(0,3)+' payslip' : '', p45 ? 'P45' : ''].filter(Boolean).join(' · ') || 'Not set', 'Match your payslip’s PAYE'],
      ] : []),
    ]],
    ...(hasPay ? [['See your pay', [
      ['payslips','Expected payslips','cash','var(--tint-green)','#059669',''],
      ...(taxView ? [['taxcalc','Tax & £100k calculator','calc','var(--tint-green)','#059669','']] : []),
      ['rates','Hourly rates & pay scales','clock','var(--tint-blue)','#2563eb',''],
    ]]] : []),
    ['Your data', [
      ['import','Bulk input overtime','dl','var(--tint-green)','#059669', settings.paidImport ? fmtGBP(settings.paidImport.amount) : ''],
      ['archive','Archived tax years','cal','var(--tint-blue)','#2563eb',''],
      ['export','Reports & export','share','var(--tint-amber)','#d97706',''],
      ['account','Account & data','user','var(--tint-blue)','#2563eb', session ? 'Signed in' : 'Not signed in', 'Sign-in, backup, restore, wipe data'],
    ]],
    [isWide ? 'Support' : 'App & support', [
      ...(isWide ? [] : [['theme','Theme','sun','var(--tint-amber)',BRASS, themeLabel]]),
      ['guide','User guide (PDF)','doc','var(--tint-blue)','#2563eb','','How to use every part of the app','/user-guide.pdf'],
      ['help','Help & suggestions','mail','var(--tint-blue)','#2563eb',''],
      ['privacy','Privacy notice','shield','var(--tint-blue)','#2563eb',''],
    ]],
    // Adam's other apps. They open in a new tab rather than as a page here.
    ['My Other Apps', [
      ['app-atoc','ATOC Zone Check','train','var(--tint-blue)','#2563eb','','Check your ATOC travel zones','https://zonetravel.vercel.app/'],
      ['app-barclay','Barclaycard Expense Builder','card','var(--tint-green)','#059669','','Build your Barclaycard expense claims','https://raspbarclayexp.vercel.app/'],
      ['app-help','Nearest Help','pin','var(--tint-red)','#dc2626','','Nearest trauma centre, A&E and police station','https://nearest-help.vercel.app/'],
    ]],
  ];
  const TITLES = Object.fromEntries(ROW_GROUPS.flatMap(([,rows])=>rows.map(r=>[r[0],r[1]])));
  const rowTap = key => key==='help' ? null : key==='privacy' ? ()=>setPrivacyNoticeOpen(true) : ()=>setPage(key);
  const firstKey = ROW_GROUPS[0]?.[1]?.[0]?.[0];
  firstKeyRef.current = firstKey;
  // Side by side it sits under the headings, so the two columns get the height.
  const thanksCard = (
<div style={{...S.card,marginBottom:'12px',...(split?{marginTop:'14px'}:isWide?{maxWidth:'860px',marginLeft:'auto',marginRight:'auto',boxSizing:'border-box'}:null)}}>
        <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'6px'}}>
          {/* The cup lifts and tips to the right every few seconds, as if
              someone's taking a sip; the steam fades while it's tipped. */}
          <svg className="coffee-sip" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#d97706" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{flexShrink:0,overflow:'visible'}} aria-hidden="true">
            <g className="coffee-cup"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/></g>
            <g className="coffee-steam"><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></g>
          </svg>
          <div style={{fontWeight:900,fontSize:'14px',color:'var(--ink)'}}>Want to say thanks?</div>
        </div>
        <div style={{fontSize:'11.5px',color:'var(--muted)',fontWeight:600,lineHeight:1.6}}>
          A lot of late nights, caffeine, and swearing went into building and hosting this. If it's making your life easier and you'd like to say thanks, come and find me and buy me a coffee.
        </div>
        <div style={{fontSize:'11.5px',color:'var(--muted)',fontWeight:600,marginTop:'8px'}}>Cheers for the support!</div>
      </div>
  );
  const renderGroups = groups => (
    <div>
      {groups.map(([title, rows], gi)=>(
        <div key={title}>
          <div style={{fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.07em',padding:gi?'14px 4px 6px':'2px 4px 6px'}}>{title}</div>
          <div style={{...S.card,padding:0,overflow:'hidden'}}>
            {rows.map(([key,label,icon,tint,col,value,sub,href],ri)=>{
              const on = split && page===key;
              const inner = (<>
                {!compact&&<div style={{background:tint,padding:'7px',borderRadius:'10px',display:'flex',flexShrink:0}}><Ico n={icon} s={16} c={col}/></div>}
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontWeight:800,fontSize:compact?'13px':'13.5px',color:'var(--ink)'}}>{label}</div>
                  {sub&&!compact&&<div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'1px'}}>{sub}</div>}
                </div>
                {value&&!compact&&<span style={{fontSize:'12px',fontWeight:700,color:'var(--muted)',whiteSpace:'nowrap',maxWidth:'45%',overflow:'hidden',textOverflow:'ellipsis'}}>{value}</span>}
                {!compact&&<span style={{display:'flex',transition:'transform 0.25s',transform:'none',opacity:split&&!on?0.5:1}}><Ico n={href?'ext':'cR'} s={14} c="var(--quiet)" w={2.4}/></span>}
              </>);
              const rowStyle = {display:'flex',alignItems:'center',gap:'11px',width:'100%',padding:compact?'11px 12px':'12px 14px',background:on?'var(--tint-brass)':'none',border:'none',borderTop:ri?'1px solid var(--border-2)':'none',textAlign:'left',fontFamily:'inherit',cursor:'pointer',textDecoration:'none',boxShadow:on?`inset 3px 0 0 ${BRASS}`:'none'};
              if (href) return <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="tap-row" style={rowStyle}>{inner}</a>;
              return key==='help'
                ? <a key={key} href="mailto:ajstephe@me.com?subject=Overtime%20%26%20Shift%20Tracker%20—%20Feedback" className="tap-row" style={rowStyle}>{inner}</a>
                : <Fragment key={key}>
                    <button ref={el=>{ rowRefs.current[key]=el; }} type="button" onClick={rowTap(key)} aria-current={on?'page':undefined} className="tap-row" style={{...rowStyle,scrollMarginTop:'12px'}}>{inner}</button>
                  </Fragment>;
            })}
          </div>
        </div>
      ))}
    </div>
  );
  // My Other Apps is the last group: just above the thanks card side by
  // side, and below App & support on a phone.
  const moreList = renderGroups(ROW_GROUPS);
  const placeDetail = node => node;
  // Above an opened page: ‹ More (phone) and the page's name.
  const pageHeader = page && (
    <div style={{marginBottom:'12px'}}>
      {!split&&<button type="button" onClick={()=>setPage(null)} style={{display:'inline-flex',alignItems:'center',gap:'4px',background:'none',border:'none',padding:'2px 0 8px',fontFamily:'inherit',fontSize:'14px',fontWeight:800,color:BRASS,cursor:'pointer'}}><Ico n="cL" s={15} c={BRASS} w={2.6}/>More</button>}
      <div style={{fontSize:split?'18px':'19px',fontWeight:900,color:'var(--ink)',letterSpacing:'-0.3px'}}>{configSetupIncomplete && !TITLES[page] ? 'Rank & pay point' : TITLES[page]}</div>
    </div>
  );

  return (
    <div className={animClass} style={{padding:'14px',paddingBottom:isWide&&split?'14px':'calc(96px + env(safe-area-inset-bottom))'}}>
      {/* An item opened in place sits inside the list's card, so its own
          card frame is dropped there (no box inside a box). Specific enough
          to beat the themes that restyle every card (Insert Coin, Miami…),
          which otherwise left a square outline round it. */}
      <style>{`:root:root .more-inline.more-inline > div > div[style] { background: none !important; border: none !important; box-shadow: none !important; padding: 0 !important; margin: 0 !important; border-radius: 0 !important; }`}</style>
      <div style={{display:(split||!page)?'flex':'none',alignItems:'center',justifyContent:'space-between',marginBottom:'16px',...(isWide?{maxWidth:split?'1120px':'860px',marginLeft:'auto',marginRight:'auto'}:null)}}>
        {(split||!page)&&<h2 style={{fontSize:'19px',fontWeight:900,color:'var(--ink)',margin:0,letterSpacing:'-0.5px'}}>More</h2>}
        {savedBadge&&<div style={{display:'flex',alignItems:'center',gap:'5px',background:'var(--tint-green)',border:'1px solid var(--border-2)',borderRadius:'9px',padding:'4px 9px'}}><Ico n="check" s={12} c="#059669"/><span style={{fontSize:'11px',fontWeight:900,color:'var(--text-green-deep)'}}>Saved</span></div>}
        {/* Mobile-only — same low-key icon pill as the Home screen's
            sign-out button, duplicated here on the title line (right
            aligned) since this tab no longer carries its own sign-out
            box further down. */}
        {!isWide && session&&(
          <button onClick={()=>setSignOutConfirmOpen(true)} style={{display:'flex',alignItems:'center',gap:'7px',background:'var(--surface)',border:'1px solid var(--border-2)',borderRadius:'20px',padding:'8px 14px',cursor:'pointer',fontFamily:'inherit'}}>
            <FireExitIcon size={15} color="#059669"/>
            <span style={{fontWeight:700,fontSize:'12px',color:'#059669'}}>Sign out</span>
          </button>
        )}
      </div>

      {/* ── Desktop: the six settings sections below reflow into a
           2-column grid instead of one long vertical stack. Each
           card still expands independently — a taller expanded card
           just makes its own grid row taller, same as any 2-up
           layout. Mobile is untouched (grid only turns on at isWide). ── */}
      {/* ── Want to say thanks — its own full-width card, same shape
           as Appearance below, sitting above it. One shared card for
           both mobile and desktop now (it used to be split: folded
           into the Help & Suggestions box on mobile, and a separate
           card further down the grid on desktop). ── */}
      {!split&&!page&&thanksCard}

      {/* ── Appearance — not an accordion like the rest of this tab;
           a 3-way choice doesn't need to hide behind a "tap to
           expand". Sits outside the grid on desktop too, full-width,
           since a 2-up grid cell would leave it looking cramped next
           to a tall accordion. ── */}

      <div ref={wrapRef} style={{...(isWide?{maxWidth:split?'1120px':'860px',margin:'0 auto'}:null),...(split?{display:'grid',gridTemplateColumns:compact?`${wrapW<760?150:190}px minmax(0,1fr)`:'minmax(250px,300px) minmax(0,1fr)',gap:isWide?'22px':'16px',alignItems:'start'}:null)}}>
      {(split||!page)&&<div style={split?(panes?{height:`${paneH}px`,overflowY:'auto',overscrollBehavior:'contain',padding:'0 4px 8px 2px',margin:'0 -4px 0 -2px'}:{position:'sticky',top:'12px',maxHeight:mainH?`${mainH-24}px`:'calc(100dvh - 160px)',overflowY:'auto',overscrollBehavior:'contain',paddingBottom:'6px'}):undefined}>{moreList}{split&&thanksCard}{split&&<VersionLine/>}</div>}
      {/* The opened item: on the right when side by side, otherwise its
          own page with ‹ More to go back. */}
      {page&&placeDetail(<div ref={paneRef} key={split?page:undefined} className={split?'accordion-in':undefined} style={{minWidth:0,...(panes?{height:`${paneH}px`,overflowY:'auto',overscrollBehavior:'contain',padding:'0 6px 12px 4px',margin:'0 -6px 0 -4px'}:null)}}>
      {pageHeader}
      {page==='theme'&&<div style={{...S.card,padding:'13px 16px',marginBottom:'12px'}}>
        {/* The page title says Theme, so no header of its own here. */}
        <div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',marginBottom:'10px'}}>Light, dark, or a different look entirely.</div>
        {/* Pro is short for Professional Light —
            the sliding pill (SegSlider) measures each segment's own
            offsetLeft/offsetWidth to animate between them, which only works
            for a single non-wrapping row. Eight options no longer fit at
            equal width on a narrow phone, so segments size to their own
            label (flexShrink:0) instead of splitting the row evenly, and
            the track scrolls horizontally rather than wrapping — SegSlider's
            offsetLeft/offsetWidth measurements are unaffected by scroll
            position, so the pill still lands correctly either way. */}
        {isWide ? (<>
          {specialCards&&secHead('Everyday')}
          <SegSlider activeKey={themeMode} trackStyle={{display:'flex',gap:'6px',overflowX:'auto',padding:'3px 1px'}} indicatorStyle={{...themeIndicator,opacity:specialActive?0:1}}>{themeButtons}</SegSlider>
          {specialCards&&<div style={{marginTop:'14px',maxWidth:'420px'}}>{secHead('Special')}{specialCards}</div>}
        </>) : (
          /* Phone: a native dropdown (the OS wheel/sheet picker) instead of
             a sideways-scrolling row — fourteen themes no longer fit. */
          <>
          {specialCards&&<div style={{marginBottom:'14px'}}>{secHead('Special')}{specialCards}</div>}
          {specialCards&&secHead('All themes')}
          <div style={{position:'relative'}}>
            <AppSelect aria-label="Theme" value={themeMode} onChange={e=>setTheme(e.target.value)} style={{width:'100%',appearance:'none',WebkitAppearance:'none',padding:'12px 40px 12px 14px',borderRadius:'11px',border:'1px solid var(--border)',background:'var(--surface-2)',color:'var(--ink)',fontFamily:'inherit',fontWeight:800,fontSize:'16px',cursor:'pointer'}}>
              {specialOptions.length>0 ? <>
                <optgroup label="Special">{specialOptions.map(([v,lbl])=><option key={v} value={v} data-note={seasonUntil(v).replace(/^until/,'to')}>{lbl}</option>)}</optgroup>
                <optgroup label="Everyday">{everydayOptions.map(([v,lbl])=><option key={v} value={v}>{lbl}</option>)}</optgroup>
              </> : themeOptions.map(([v,lbl])=><option key={v} value={v}>{lbl}</option>)}
            </AppSelect>
            <span aria-hidden="true" style={{position:'absolute',right:'14px',top:'50%',transform:'translateY(-50%)',pointerEvents:'none',color:'var(--muted)',display:'flex'}}><Ico n="cD" s={16} w={2.4}/></span>
          </div>
          </>
        )}
      </div>}

      {/* ── Section labels — pure grouping, no functional change. On
           desktop each spans the full width of the 2-column grid so the
           cards under it read as one group. ── */}

      {/* ── Configuration — now a single collapsible unit like the
           other cards, except it forces itself open for as long as
           rank/pay point setup is incomplete (see configShown above)
           — that part was never meant to be hideable. ── */}
      {(['pay','taxcode','ytd','rates'].includes(page)||configSetupIncomplete)&&(()=>{
        const cardHeader = (
          <button disabled={configSetupIncomplete} onClick={configSetupIncomplete?undefined:()=>{ if(isWide){setDedExpanded(false);setTaxImpactExpanded(false);setFinancialYearsExpanded(false);setExportDataExpanded(false);setDataManagementExpanded(false);setImportExpanded(false);} const wasOpen = configExpanded || justCompletedSetup; setJustCompletedSetup(false); setConfigExpanded(!wasOpen); }} className={configSetupIncomplete?'':'tap-row'} style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',width:'100%',background:'none',border:'none',padding:0,textAlign:'left',fontFamily:'inherit',cursor:configSetupIncomplete?'default':'pointer',marginBottom:(configShown&&(!isWide||configSetupIncomplete||justCompletedSetup))?'13px':0}}>
            <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
              <div style={{background:'var(--tint-blue)',padding:isWide?'11px':'9px',borderRadius:'13px'}}><Ico n="cog" s={isWide?21:17} c="#2563eb"/></div>
              <div><div style={{fontWeight:900,fontSize:'14px',color:'var(--ink)'}}>Config, rates &amp; pay scales</div><div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>Rank, pay point, rates</div></div>
            </div>
            {!configSetupIncomplete && (
              <span style={{display:'flex',alignItems:'center',gap:'3px',flexShrink:0}}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{transition:'transform 0.35s cubic-bezier(.65,0,.35,1)',transform:configShown?'rotate(180deg)':'rotate(0deg)'}}><polyline points="6 9 12 15 18 9"/></svg>
              </span>
            )}
          </button>
        );
        const cardBody = configShown && (
        <>
        {(page==='pay'||configSetupIncomplete)&&<>
        <div style={{marginBottom:'13px'}}>
          <div style={{display:'flex',alignItems:'center',gap:'6px',marginBottom:'7px'}}>
            <label style={{...S.lbl,marginBottom:0}}>Rank</label>
            {!settings.rank&&<span style={{fontSize:'10px',fontWeight:900,color:'var(--text-red-deep)',background:'var(--tint-red)',padding:'2px 7px',borderRadius:'6px',textTransform:'uppercase',letterSpacing:'0.06em'}}>Start here</span>}
          </div>
          {/* setup-pulse-urgent is back on this wrapper — pulled off it
              entirely during the "why does picking Rank jump back and
              close Pay Point" investigation, on suspicion the animation
              itself was force-closing the native <select> popup. It
              wasn't: the real causes turned out to be a render-timing
              remount, an involuntary desktop modal pop-out, an
              unconditional push on mount, and a stale out-of-order
              realtime echo — all in App.jsx's sync/render logic, nothing
              here. Safe to restore. Still deliberately using the
              transform-free urgentPulse (opacity + box-shadow only, see
              its keyframes) rather than the original scale() version —
              animating transform on a native <select>'s ancestor is a
              real, separate risk on some browsers regardless of whether
              it was ever the actual cause here, so no reason to bring
              that part back too. */}
          <div className={!settings.rank?'setup-pulse-urgent':''} style={{borderRadius:'13px',position:'relative'}}>
            <AppSelect aria-label="Rank" style={{...S.sel,paddingRight:'36px',border: !settings.rank ? '2px solid #dc2626' : '1px solid var(--border-2)',fontWeight: !settings.rank ? 900 : 700}} value={pendingPay ? pendingPay.rank : settings.rank} onChange={e=>{
              const r=e.target.value;
              if (setUp) {
                // Once set up, a change waits for its "from" date below.
                if (!r || (r===settings.rank)) return setPendingPay(null);
                return setPendingPay({ rank:r, service:'' });
              }
              if(!r) return saveSett({...settings,rank:'',service:''});
              saveSett({...settings,rank:r,service:''});
            }}>
              <option value="">Choose your rank</option>
              {Object.keys(PAY_RATES).map(k=><option key={k} value={k}>{k}</option>)}
            </AppSelect>
            {/* appearance:'none' above strips the native dropdown arrow for
                custom styling — nothing was ever drawn in to replace it, so
                this looked like a plain text box with no hint it opens a
                list. pointer-events:'none' so it doesn't steal the select's
                own click target. */}
            <div style={{position:'absolute',right:'13px',top:'50%',transform:'translateY(-50%)',pointerEvents:'none',display:'flex'}}><Ico n="cD" s={13} c="var(--quiet)" w={2.5}/></div>
          </div>
        </div>
        {/* Gated on PAY_RATES[settings.rank] actually existing, not just
            settings.rank being truthy — a rank string that's no longer a
            valid key (synced down from before a pay-scale rename, or from
            an old backup) used to still pass this check and then crash on
            Object.keys(PAY_RATES[settings.rank]) below. Now it just
            behaves like no rank is set, matching how App.jsx's own two
            rate lookups already treat this defensively. */}
        {PAY_RATES[pendingPay ? pendingPay.rank : settings.rank]&&(
          <div>
            <div style={{display:'flex',alignItems:'center',gap:'6px',marginBottom:'7px'}}>
              <label style={{...S.lbl,marginBottom:0}}>Pay Point</label>
              {!settings.service&&<span style={{fontSize:'10px',fontWeight:900,color:'var(--text-red-deep)',background:'var(--tint-red)',padding:'2px 7px',borderRadius:'6px',textTransform:'uppercase',letterSpacing:'0.06em'}}>Now this</span>}
            </div>
            {/* Same restoration, same reasoning, as Rank's wrapper above. */}
            <div className={!settings.service?'setup-pulse-urgent':''} style={{borderRadius:'13px',position:'relative'}}>
              <AppSelect aria-label="Pay point" style={{...S.sel,paddingRight:'36px',border: !settings.service ? '2px solid #dc2626' : '1px solid var(--border-2)',fontWeight: !settings.service ? 900 : 700}} value={pendingPay ? pendingPay.service : settings.service} onChange={e=>{
                const v = e.target.value;
                if (setUp) {
                  const r = pendingPay ? pendingPay.rank : settings.rank;
                  if (r===settings.rank && v===settings.service) return setPendingPay(null);
                  return setPendingPay({ rank:r, service:v });
                }
                saveSett({...settings,service:v});
              }}>
                <option value="">Choose your pay point</option>
                {Object.keys(PAY_RATES[pendingPay ? pendingPay.rank : settings.rank]).map(p=><option key={p} value={p}>{p}</option>)}
              </AppSelect>
              <div style={{position:'absolute',right:'13px',top:'50%',transform:'translateY(-50%)',pointerEvents:'none',display:'flex'}}><Ico n="cD" s={13} c="var(--quiet)" w={2.5}/></div>
            </div>
          </div>
        )}
        {pendingPay && (
          <div style={{marginTop:'12px',background:'var(--tint-blue)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'12px 13px'}}>
            {pendingPay.service ? (<>
              <div style={{fontSize:'13px',fontWeight:800,color:'var(--ink)',marginBottom:'3px'}}>When did {pendingPay.service} start?</div>
              <div style={{fontSize:'11.5px',fontWeight:600,color:'var(--muted)',lineHeight:1.5,marginBottom:'9px'}}>Shifts and paydays before this date keep {settings.service}'s rates.</div>
              <button type="button" onClick={()=>openCustomDatePicker(pendingFrom, v=>setPendingFrom(v), `When did ${pendingPay?.service||"it"} start?`)} style={{...S.inp,marginBottom:'9px',display:'flex',alignItems:'center',gap:'8px',textAlign:'left',cursor:'pointer',fontFamily:'inherit',fontSize:'14px',fontWeight:700,color:'var(--ink)'}}><Ico n="cal" s={15} c="var(--muted)"/>{pendingFrom?new Date(pendingFrom+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric'}).replace(/\bSep\b/,'Sept'):'Pick a date'}</button>
              <div style={{display:'flex',gap:'8px',flexWrap:'wrap'}}>
                <button onClick={()=>confirmPayChange(false)} style={{flex:'1 1 140px',background:BRASS,color:'#fff',border:'none',borderRadius:'10px',padding:'10px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit'}}>Save change</button>
                <button onClick={()=>setPendingPay(null)} style={{flex:'0 0 auto',background:'var(--surface)',color:'var(--muted)',border:'1px solid var(--border)',borderRadius:'10px',padding:'10px 14px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit'}}>Cancel</button>
              </div>
              <button onClick={()=>confirmPayChange(true)} style={{background:'none',border:'none',padding:'9px 0 0',fontSize:'11.5px',fontWeight:800,color:BRASS,cursor:'pointer',fontFamily:'inherit'}}>It was always {pendingPay.service} — correct it for every date</button>
            </>) : (
              <div style={{fontSize:'12px',fontWeight:700,color:'var(--muted)'}}>Now choose the new pay point. <button onClick={()=>setPendingPay(null)} style={{background:'none',border:'none',padding:0,color:'#2563eb',fontWeight:800,cursor:'pointer',fontFamily:'inherit',textDecoration:'underline',fontSize:'12px'}}>Cancel</button></div>
            )}
          </div>
        )}
        {!pendingPay && Array.isArray(settings.payHistory) && settings.payHistory.length>1 && (
          <div style={{marginTop:'12px',fontSize:'11.5px',fontWeight:600,color:'var(--muted)',lineHeight:1.6}}>
            {[...settings.payHistory].sort((a,b)=>(a.from||'').localeCompare(b.from||'')).map((h,i,arr)=>{
              const next = arr[i+1];
              const d = x => new Date(x+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
              return <div key={i}><b style={{color:'var(--ink)'}}>{h.service}</b>{h.from?` from ${d(h.from)}`:''}{next?` until ${d(new Date(new Date(next.from+'T12:00:00').getTime()-86400000).toISOString().slice(0,10))}`:''}</div>;
            })}
            <button onClick={undoLastPayChange} style={{background:'none',border:'none',padding:'4px 0 0',fontSize:'11.5px',fontWeight:700,color:'#2563eb',textDecoration:'underline',cursor:'pointer',fontFamily:'inherit'}}>Undo the last change</button>
          </div>
        )}
        </>}
        {page==='taxcode'&&settings.rank&&settings.service&&<TaxCodeEditor bare settings={settings} saveSett={saveSett} S={S} BRASS={BRASS}/>}
        {page==='ytd'&&settings.rank&&settings.service&&<ForceMoveEditor bare settings={settings} saveSett={saveSett} S={S} BRASS={BRASS} MONO={MONO}/>}
        {page==='ytd'&&settings.rank&&settings.service&&<PayslipYtdEditor settings={settings} saveSett={saveSett} S={S} BRASS={BRASS} MONO={MONO}/>}

        {/* Same defensive gate as the Pay Point block above — checks the
            lookup actually resolves rather than just that both strings are
            non-empty, so an invalid rank/service pair can't reach the
            unguarded PAY_RATES[rank][service] below. */}
        {page==='rates'&&PAY_RATES[settings.rank]?.[settings.service]&&(()=>{
          const svcData = PAY_RATES[settings.rank][settings.service];
          return (
            <div>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px'}}>
                {[['Before 1 Sept 2026','pre','var(--muted)','var(--surface-2)'],['From 1 Sept 2026','post','#2563eb','var(--surface)']].map(([label,key,col,bg])=>(
                  <div key={key} style={{background:bg,borderRadius:'12px',padding:'12px',border:key==='post'?'1.5px solid var(--border-2)':'1px solid var(--border-2)'}}>
                    <div style={{fontSize:'10px',fontWeight:900,color:col,textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'8px'}}>{label}</div>
                    {['Base','1.33×','1.5×','2×'].map((lbl,i)=>(
                      <div key={lbl} style={{display:'flex',justifyContent:'space-between',marginBottom:'4px'}}>
                        <span style={{fontSize:'10px',fontWeight:700,color:'var(--muted)'}}>{lbl}</span>
                        <span style={{fontSize:'10px',fontWeight:900,color:key==='post'?'var(--text-navy)':'var(--muted)'}}>£{(svcData[key][['base','r133','r150','r200'][i]]||0).toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>

              <div style={{borderTop:'1px solid var(--border-2)',marginTop:'16px',paddingTop:'14px'}}>
                <div style={{fontSize:'10px',fontWeight:900,color:'var(--muted)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'10px'}}>Published pay scales</div>
                {/* With a rank and pay point set, show that rank only, your own
                    row highlighted plus the pay points either side; "Show all
                    pay scales" brings back both full tables. */}
                {(()=>{
                  const mine = settings.rank && settings.service && PAY_RATES[settings.rank]?.[settings.service];
                  const ranks = (mine && !showAllScales) ? [settings.rank] : ['Constable','Sergeant'];
                  const visiblePoints = rank => {
                    const pts = Object.keys(PAY_RATES[rank]);
                    if (!mine || showAllScales || rank!==settings.rank) return pts;
                    const i = pts.indexOf(settings.service);
                    return pts.slice(Math.max(0,i-1), i+2);
                  };
                  return (<>
                {ranks.map(rank=>(
                  <div key={rank} style={{marginBottom: rank==='Constable' && ranks.length>1 ? '16px' : 0}}>
                    <div style={{fontSize:'10px',fontWeight:900,color:'var(--text-navy)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'7px'}}>{rank}</div>
                    {/* Each pay point's national salary from 1 Sept 2026, and beside
                        it the same salary with London Weighting and London
                        Allowance added: the "Standard Rate" a Met payslip shows.
                        Only today's scale is shown; the pre-Sept rates stay in
                        PAY_RATES for working out pay before 1 Sept. */}
                    <div style={{display:'grid',gridTemplateColumns:'minmax(0,1.3fr) repeat(2, minmax(0,1fr))',gap:0,alignItems:'stretch'}}>
                      <div style={{fontSize:'8px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',paddingBottom:'5px',borderBottom:'1px solid var(--border-2)',display:'flex',alignItems:'flex-end'}}>Pay Point</div>
                      {['post'].map(k=>(
                        <Fragment key={k}>
                          <div style={{fontSize:'8px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',textAlign:'right',padding:'0 4px 5px',borderBottom:'1px solid var(--border-2)',lineHeight:1.35,display:'flex',flexDirection:'column',justifyContent:'flex-end'}}><div>National</div></div>
                          <div style={{fontSize:'8px',fontWeight:900,color:BRASS,textTransform:'uppercase',textAlign:'right',padding:'0 4px 5px',borderBottom:'1px solid var(--border-2)',lineHeight:1.35,display:'flex',flexDirection:'column',justifyContent:'flex-end'}}><div>Inc weighting</div></div>
                        </Fragment>
                      ))}
                      {visiblePoints(rank).map(point=>{
                        const data = PAY_RATES[rank][point];
                        const me = rank===settings.rank && point===settings.service;
                        const cell = {fontSize:'11px',padding:'6px 4px',background:me?'var(--tint-brass)':'transparent',textAlign:'right',whiteSpace:'nowrap',display:'flex',alignItems:'center',justifyContent:'flex-end'};
                        return (
                        <div key={point} style={{display:'contents'}}>
                          <div style={{...cell,textAlign:'left',whiteSpace:'normal',fontWeight:me?900:700,color:'var(--ink)',boxShadow:me?`inset 3px 0 0 ${BRASS}`:'none',justifyContent:'flex-start',paddingLeft:me?'11px':'8px'}}><div>{point}{me&&<span style={{fontWeight:700,color:'var(--muted)'}}> · you</span>}</div></div>
                          {['post'].map(k=>(
                            <Fragment key={k}>
                              <div style={{...cell,fontWeight:k==='post'?900:700,color:k==='post'?'var(--text-navy)':'var(--muted)'}}>£{data.salary[k].toLocaleString('en-GB')}</div>
                              <div style={{...cell,fontWeight:900,color:BRASS}}>£{(data.salary[k]+LONDON_WEIGHTING[k]+LONDON_ALLOWANCE[k]).toLocaleString('en-GB')}</div>
                            </Fragment>
                          ))}
                        </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {mine&&(
                  <button type="button" onClick={()=>setShowAllScales(v=>!v)} style={{display:'block',width:'100%',marginTop:'10px',background:'none',border:'none',padding:'6px',fontSize:'12.5px',fontWeight:800,color:BRASS,cursor:'pointer',fontFamily:'inherit'}}>{showAllScales?'Show fewer':'Show all pay scales'}</button>
                )}
                  </>);
                })()}
                <div style={{marginTop:'12px',fontSize:'9px',fontWeight:600,color:'var(--quiet)',lineHeight:1.5}}>Pay scales from 1 Sept 2026. National figures exclude London pay. Inc weighting adds London Weighting (£3,261) and London Allowance (£6,819): the Standard Rate on a Met payslip.</div>
              </div>
            </div>
          );
        })()}
        </>
        );
        // Desktop: only the genuinely user-toggled open state pops out as
        // a modal — the forced-open-while-setup-incomplete case (and the
        // one-render-longer justCompletedSetup tail right after it
        // finishes, from App.jsx) both stay inline even on desktop: landing
        // here organically (the More.. nav item, say) with setup still
        // incomplete is a first-run nudge, not something tapped open, so
        // it shouldn't hijack into a popup on its own.
        const showInline = configShown;
        const showModal = false;
        if (showModal) configModalContentRef.current = <>{cardHeader}<div style={{marginTop:'13px'}}>{cardBody}</div></>;
        return (
          <>
            <div style={S.card}>
              {showInline && cardBody ? <div className="accordion-in">{cardBody}</div> : null}
            </div>
            {configModalMounted && contentWrapRef.current && createPortal(
              <div ref={configModalTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Config, rates & pay scales" className={'modal-pop'+(showModal?'':' pop-out')} style={modalBoxStyle(S.card)}>{configModalContentRef.current}</div>,
              contentWrapRef.current
            )}
          </>
        );
      })()}

      {/* ── Monthly deductions (its own card) ──
          Things taken off every payslip that the app can't know about —
          Police Federation, ATOC, regular savings — so take-home matches the
          bank. Each is named, a monthly amount, and either after tax (most)
          or before tax and NI (salary sacrifice). Kept in the encrypted
          settings like everything else. Sits beside Config on desktop. */}
      {page==='deductions'&&(()=>{
        // Edits go into a draft and only reach the payslip maths (and sync)
        // when Save is tapped, so half-typed amounts never move take-home.
        const saved = Array.isArray(settings.deductions) ? settings.deductions : [];
        const list = dedDraft ?? saved;
        const save = l => setDedDraft(l);
        const dirty = dedDraft!==null && JSON.stringify(dedDraft)!==JSON.stringify(saved);
        const commit = () => {
          const clean = list.filter(d=>d.name.trim() || parseFloat(d.amount)>0).map(d=>({...d,name:d.name.trim()||'Deduction'}));
          saveSett({...settings, deductions:clean}); setDedDraft(null);
          // Saved: close the card. Straight after first-time setup that goes
          // on to Home; otherwise stay on More, back at the top.
          // Phone: back to the list. Computer: the page stays open beside it.
          if (!isWide) setPage(null);
          if (addToast) addToast('Deductions saved. Take-home updated', 'success');
          else setDedSavedAt(Date.now());
          if (dedFromSetup.current && setTab) { dedFromSetup.current = false; setTab('dashboard'); }
          else {
            // The app scrolls inside its main panel, not the window.
            let el = dedCardRef.current?.parentElement;
            while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
            (el || window).scrollTo({ top: 0, behavior: 'smooth' });
          }
        };
        const upd = (id,patch) => save(list.map(d=>d.id===id?{...d,...patch}:d));
        const add = (name='') => save([...list,{id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),name,amount:'',when:PRE_TAX.includes(name)?'before':'after'}]);
        const curIdx = PAY_PERIODS.findIndex(p=>p.start<=localDateStr() && localDateStr()<=p.end);
        const curMonth = PAY_PERIODS[curIdx]?.month;
        const total = list.reduce((a,d)=>a+deductionFor(d,curMonth),0);
        // Presets, A–Z. Cycle2Work is salary sacrifice, so it starts before tax & NI.
        const SUGG = DEDUCTION_PRESETS;
        const PRE_TAX = PRE_TAX_PRESETS;
        const unused = SUGG.filter(n=>!list.some(d=>d.name.toLowerCase()===n.toLowerCase()));
        return (
          <>
            {(()=>{ const cardHeader = (
            <button onClick={()=>{ if(isWide){setConfigExpanded(false);setTaxImpactExpanded(false);setFinancialYearsExpanded(false);setExportDataExpanded(false);setDataManagementExpanded(false);setImportExpanded(false);} setDedExpanded(v=>!v); }} aria-expanded={dedExpanded} style={{display:'flex',alignItems:'center',gap:'8px',width:'100%',background:'none',border:'none',padding:0,cursor:'pointer',textAlign:'left',fontFamily:'inherit'}}>
              <div style={{background:'var(--tint-green)',padding:isWide?'11px':'9px',borderRadius:'13px'}}><Ico n="cash" s={isWide?21:17} c="#059669"/></div>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontWeight:900,fontSize:'14px',color:'var(--ink)'}}>Monthly deductions</div>
                <div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>{list.length?`${list.length} set up · taken off your take-home`:'Fed subs, ATOC, savings…'}</div>
              </div>
              {list.length>0&&<div style={{textAlign:'right',flexShrink:0}}><div style={{fontFamily:MONO,fontSize:'14px',fontWeight:800,color:'var(--text-red-deep)'}}>{total>0.005?"−":""}£{total.toFixed(2)}</div><div style={{fontSize:'10px',fontWeight:700,color:'var(--quiet)'}}>{curMonth?`${PAY_PERIODS[curIdx].short.slice(0,3)} pay`:'a month'}</div></div>}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{flexShrink:0,transition:'transform 0.35s cubic-bezier(.65,0,.35,1)',transform:dedExpanded?'rotate(180deg)':'none'}}><polyline points="6 9 12 15 18 9"/></svg>
            </button>);
            const cardBody = dedExpanded && (<>
            {/* Same note as setup, so nobody adds what payroll already takes. */}
            <div style={{display:'flex',alignItems:'flex-start',gap:'8px',background:'var(--tint-green)',border:'1px solid var(--border-2)',borderRadius:'11px',padding:'9px 11px',marginBottom:'10px'}}>
              <span style={{display:'flex',flexShrink:0,marginTop:'1px'}}><Ico n="check" s={14} c="#059669" w={2.6}/></span>
              <span style={{fontSize:'12px',color:'var(--text-green-deep)',lineHeight:1.45,fontWeight:600}}>{pensionOptedOut(settings, curMonth) ? 'Income tax (PAYE), National Insurance' : 'Your pension, income tax (PAYE), National Insurance'}{hasStudentLoan(slPlanOn(settings, curMonth)) ? ' and student loan' : ''} are worked out and taken off automatically, so there's no need to add them here.</span>
            </div>
            {/* Police pension opt-out: off from a pay month, and back on
                from a later one if they rejoin. Saved straight away. */}
            {(()=>{
              const ch = Array.isArray(settings.pensionOptOut) ? settings.pensionOptOut : [];
              const outNow = pensionOptedOut(settings, curMonth);
              const setCh = next => { const { pensionOptOut, ...rest } = settings; saveSett(next.length ? { ...rest, pensionOptOut:next } : rest); };
              const sorted = [...ch].map((c,i)=>({...c,i})).sort((a,b)=>payDateOf({month:a.from}).localeCompare(payDateOf({month:b.from})));
              const last = sorted[sorted.length-1];
              const nextMonth = () => { const li = last ? PAY_PERIODS.findIndex(p=>p.month===last.from) : -1; return PAY_PERIODS[Math.min(11, Math.max(curIdx, li+1, 0))].month; };
              // Switching changes things from this pay month on; earlier
              // months keep whatever they had.
              const pick = (on) => {
                if (on === !outNow) return;
                const rest = ch.filter(c=>c.from!==curMonth);
                setCh(pensionOptedOut({ pensionOptOut:rest }, curMonth) === !on ? rest : [...rest, { from: curMonth, out: !on }]);
              };
              return (
                <div style={{background:'var(--tint-blue)',border:'1.5px solid #2563eb',borderRadius:'14px',padding:'14px',margin:'2px 0 14px',boxShadow:'0 2px 10px rgba(37,99,235,0.12)'}}>
                  <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'12px'}}>
                    <div style={{background:'var(--surface)',padding:'8px',borderRadius:'11px',display:'flex',flexShrink:0}}><Ico n="shield" s={20} c="#2563eb" w={2.2}/></div>
                    <div style={{minWidth:0,flex:1}}>
                      <div style={{fontSize:'10px',fontWeight:900,color:'#2563eb',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'2px'}}>Police pension</div>
                      <div style={{fontSize:'14.5px',fontWeight:900,color:'var(--ink)'}}>I've opted out of the police pension</div>
                      <div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',marginTop:'2px',lineHeight:1.4}}>{outNow ? 'No pension taken, so a little more tax' : 'Leave off if you pay into it. Your pension is taken off before tax automatically'}</div>
                    </div>
                    <button type="button" role="switch" aria-checked={outNow} aria-label="I've opted out of the police pension" onClick={()=>pick(outNow)}
                      style={{flex:'0 0 auto',width:'46px',height:'28px',borderRadius:'14px',border:'none',padding:0,cursor:'pointer',position:'relative',background:outNow?BRASS:'#a8b4c4',transition:'background 0.2s'}}>
                      <span style={{position:'absolute',top:'3px',left:outNow?'21px':'3px',width:'22px',height:'22px',borderRadius:'50%',background:'#fff',transition:'left 0.2s',boxShadow:'0 1px 3px rgba(0,0,0,0.3)'}}/>
                    </button>
                  </div>
                  {sorted.length>0 && <div style={{marginTop:'8px'}}>
                    {sorted.map(c=>{
                      const opts = PAY_PERIODS.some(p=>p.month===c.from) ? PAY_PERIODS : [{ month:c.from, short:c.from }, ...PAY_PERIODS];
                      const setC = patch => setCh(ch.map((x,k)=>k===c.i?{...x,...patch}:x));
                      return (
                        <div key={c.i} style={{display:'flex',alignItems:'center',gap:'6px',marginTop:'6px'}}>
                          <span style={{fontSize:'12px',fontWeight:800,color:c.out?'var(--text-amber-deep)':'var(--text-green-deep)',flex:'0 0 auto',minWidth:'104px'}}>{c.out ? 'Opted out from' : 'Back in from'}</span>
                          <select aria-label={c.out ? 'Opted out from pay month' : 'Back in from pay month'} value={c.from} onChange={e=>setC({from:e.target.value})} style={{...S.inp,flex:'1 1 auto',minWidth:0,background:'var(--surface)',padding:'8px 10px',fontSize:'14px'}}>
                            {opts.map(p=><option key={p.month} value={p.month}>{PAY_PERIODS.includes(p) ? `${p.short.slice(0,3)} pay` : p.month}</option>)}
                          </select>
                          <button type="button" aria-label="Remove" onClick={()=>setCh(ch.filter((_,k)=>k!==c.i))} style={{background:'none',border:'none',padding:'6px',cursor:'pointer',display:'flex',flexShrink:0}}><Ico n="x" s={14} c="var(--quiet)"/></button>
                        </div>);
                    })}
                    <button type="button" onClick={()=>setCh([...ch,{ from: nextMonth(), out: !last.out }])} style={{background:'none',border:'none',padding:'8px 0 0',fontSize:'12px',fontWeight:800,color:BRASS,cursor:'pointer',fontFamily:'inherit'}}>{last.out ? '+ Opted back in from a month' : '+ Opted out again from a month'}</button>
                  </div>}
                </div>);
            })()}
            {/* Student loan: the plan (and any postgraduate loan) being
                repaid, with a timeline of when it started, changed or was
                paid off. Worked out on each month's pay, like NI. */}
            {(()=>{
              const ch = Array.isArray(settings.studentLoan) ? settings.studentLoan : [];
              const now = slPlanOn(settings, curMonth);
              const on = hasStudentLoan(now);
              const setCh = next => { const { studentLoan, ...rest } = settings; saveSett(next.length ? { ...rest, studentLoan:next } : rest); };
              const sorted = [...ch].map((c,i)=>({...c,i})).sort((a,b)=>monthOrdinal(a.from)-monthOrdinal(b.from));
              const last = sorted[sorted.length-1];
              const months = [...generateFYPeriods(CURRENT_FY_YEAR-1), ...PAY_PERIODS, ...generateFYPeriods(CURRENT_FY_YEAR+1)];
              const short = m => `${m.slice(0,3)} ${m.split(' ')[1]}`;
              // The first pick covers the whole of this pay year (it's
              // usually been taken all year); later picks change things
              // from this pay month on.
              const pick = (plan, pg) => {
                const next = { plan, pg };
                if (!ch.length) { if (hasStudentLoan(next)) setCh([{ from: PAY_PERIODS[0].month, ...next }]); return; }
                const rest = ch.filter(c=>c.from!==curMonth);
                const before = slPlanOn({ studentLoan:rest }, curMonth);
                setCh(before.plan===plan && before.pg===pg ? rest : [...rest, { from: curMonth, ...next }]);
              };
              const t = thresholdsFor(payDateOf({ month: curMonth }));
              const g0 = n => '£'+n.toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
              const desc = [now.plan!=='none' && `9% of pay over ${g0(monthlyThreshold(t[now.plan]))}`, now.pg && `6% over ${g0(monthlyThreshold(t.pg))}`].filter(Boolean).join(' and ');
              const VIOLET = '#6d28d9';
              const chip = (active) => ({ border:`1.5px solid ${active?VIOLET:'var(--border)'}`, background:active?VIOLET:'var(--surface)', color:active?'#fff':'var(--muted)', borderRadius:'999px', padding: compact||!isWide ? '6px 11px' : '7px 13px', fontFamily:'inherit', fontWeight:800, fontSize:'13px', cursor:'pointer' });
              const narrow = compact || !isWide;
              return (
                <div style={{background:'color-mix(in srgb, #6d28d9 9%, var(--surface))',border:`1.5px solid ${VIOLET}`,borderRadius:'14px',padding:'14px',margin:'0 0 14px',boxShadow:'0 2px 10px rgba(109,40,217,0.12)'}}>
                  <div style={{display:'flex',alignItems:'center',gap:'12px'}}>
                    <div style={{background:'var(--surface)',padding:'8px',borderRadius:'11px',display:'flex',flexShrink:0}}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={VIOLET} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/></svg>
                    </div>
                    <div style={{minWidth:0,flex:1}}>
                      <div style={{fontSize:'10px',fontWeight:900,color:VIOLET,textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'2px'}}>Student loan</div>
                      <div style={{fontSize:'14.5px',fontWeight:900,color:'var(--ink)'}}>{on ? slPlanLabel(now) : 'No student loan'}</div>
                      <div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',marginTop:'2px',lineHeight:1.4}}>{on ? `${desc[0].toUpperCase()+desc.slice(1)} a month, taken off each payslip` : 'Pick your plan if your payslip has a student loan line'}</div>
                    </div>
                  </div>
                  <div role="radiogroup" aria-label="Student loan plan" style={{display:'flex',flexWrap:'wrap',gap:'6px',marginTop:'12px'}}>
                    {[['none','None'], ...SL_PLANS.map(p=>[p, narrow ? p : (p==='4' ? 'Plan 4 (Scotland)' : `Plan ${p}`)])].map(([k,l])=>(
                      <button key={k} type="button" role="radio" aria-checked={now.plan===k} aria-label={k==='none'?'No plan':`Plan ${k}`} onClick={()=>pick(k, now.pg)} style={{...chip(now.plan===k), minWidth: narrow && k!=='none' ? '36px' : undefined}}>{l}</button>
                    ))}
                  </div>
                  <div style={{display:'flex',alignItems:'center',gap:'12px',marginTop:'12px'}}>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:'13.5px',fontWeight:900,color:'var(--ink)'}}>Postgraduate loan too</div>
                      <div style={{fontSize:'11.5px',fontWeight:600,color:'var(--muted)'}}>6% of pay over {g0(monthlyThreshold(t.pg))} a month, on top of any plan</div>
                    </div>
                    <button type="button" role="switch" aria-checked={now.pg} aria-label="Postgraduate loan too" onClick={()=>pick(now.plan, !now.pg)}
                      style={{flex:'0 0 auto',width:'46px',height:'28px',borderRadius:'14px',border:'none',padding:0,cursor:'pointer',position:'relative',background:now.pg?VIOLET:'#a8b4c4',transition:'background 0.2s'}}>
                      <span style={{position:'absolute',top:'3px',left:now.pg?'21px':'3px',width:'22px',height:'22px',borderRadius:'50%',background:'#fff',transition:'left 0.2s',boxShadow:'0 1px 3px rgba(0,0,0,0.3)'}}/>
                    </button>
                  </div>
                  {sorted.length>0 && (
                    <div style={{background:'var(--surface)',borderRadius:'12px',padding:'10px 12px',marginTop:'12px'}}>
                      <div style={{fontSize:'12px',fontWeight:900,color:'var(--ink)',marginBottom:'2px'}}>Timeline</div>
                      {sorted.map(c=>{
                        const opts = months.some(p=>p.month===c.from) ? months : [{ month:c.from }, ...months];
                        const setC = patch => setCh(ch.map((x,k)=>k===c.i?{...x,...patch}:x));
                        const live = hasStudentLoan(c);
                        return (
                          <div key={c.i} style={{display:'flex',flexWrap:narrow?'nowrap':'wrap',alignItems:'center',gap:narrow?'5px':'6px',padding:'7px 0',borderBottom:'1px dashed var(--border)'}}>
                            <span aria-hidden="true" style={{width:'10px',height:'10px',borderRadius:'50%',flexShrink:0,background:live?VIOLET:'transparent',border:`2px solid ${VIOLET}`}}/>
                            {!narrow && <span style={{fontSize:'12px',fontWeight:800,color:'var(--muted)'}}>From</span>}
                            <select aria-label="From pay month" value={c.from} onChange={e=>setC({from:e.target.value})} style={{...S.inp,flex:narrow?'1 1 0':'0 1 auto',width:'auto',minWidth:0,background:'var(--surface-2)',padding:narrow?'6px 4px 6px 7px':'6px 8px',fontSize:'14px'}}>
                              {opts.map(p=><option key={p.month} value={p.month}>{narrow ? `${p.month.slice(0,3)} ’${p.month.slice(-2)}` : `${short(p.month)} pay`}</option>)}
                            </select>
                            <select aria-label="Plan from then" value={c.plan} onChange={e=>setC({plan:e.target.value})} style={{...S.inp,flex:narrow?'1 1 0':'0 1 auto',width:'auto',minWidth:0,background:'var(--surface-2)',padding:narrow?'6px 4px 6px 7px':'6px 8px',fontSize:'14px'}}>
                              <option value="none">{c.pg ? 'No plan' : 'Paid off'}</option>
                              {SL_PLANS.map(p=><option key={p} value={p}>Plan {p}</option>)}
                            </select>
                            <button type="button" aria-pressed={!!c.pg} aria-label="Postgraduate loan" onClick={()=>setC({pg:!c.pg})} style={{...chip(!!c.pg), padding:narrow?'5px 8px':'5px 10px', fontSize:'12px', flexShrink:0}}>{narrow ? 'PG' : c.pg ? '✓ Postgrad' : '+ Postgrad'}</button>
                            <button type="button" aria-label="Remove" onClick={()=>setCh(ch.filter((_,k)=>k!==c.i))} style={{background:'none',border:'none',padding:narrow?'4px':'6px',cursor:'pointer',display:'flex',marginLeft:'auto',flexShrink:0}}><Ico n="x" s={14} c="var(--quiet)"/></button>
                          </div>);
                      })}
                      <button type="button" onClick={()=>{ const li = months.findIndex(p=>p.month===last.from); const from = months[Math.min(months.length-1, Math.max(li+1, months.findIndex(p=>p.month===curMonth)))].month; setCh([...ch, hasStudentLoan(last) ? { from, plan:'none', pg:false } : { from, plan:'2', pg:false }]); }}
                        style={{marginTop:'8px',background:'none',border:`1.5px dashed ${VIOLET}`,color:VIOLET,borderRadius:'999px',padding:'5px 12px',fontFamily:'inherit',fontWeight:800,fontSize:'12.5px',cursor:'pointer'}}>+ Add a change</button>
                      <div aria-hidden="true" style={{display:'grid',gridTemplateColumns:'repeat(12,minmax(0,1fr))',gap:'3px',marginTop:'12px'}}>
                        {PAY_PERIODS.map(p=><span key={p.month} style={{fontSize:'9.5px',fontWeight:800,color:'var(--quiet)',textAlign:'center'}}>{p.month.slice(0,narrow?1:3)}</span>)}
                        {PAY_PERIODS.map(p=><span key={'b'+p.month} style={{height:'9px',borderRadius:'3px',background:hasStudentLoan(slPlanOn(settings,p.month))?VIOLET:'var(--border)'}}/>)}
                      </div>
                      <div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'6px'}}>This tax year: {PAY_PERIODS.filter(p=>hasStudentLoan(slPlanOn(settings,p.month))).length} of 12 paydays have a student loan deduction.</div>
                    </div>
                  )}
                </div>);
            })()}
            {list.length>0&&<div style={{display:'grid',gridTemplateColumns:isWide&&!compact?'repeat(2,minmax(0,1fr))':'minmax(0,1fr)',gap:'8px',alignItems:'start'}}>
              {list.map(d=>(
                <div key={d.id} style={{background:'var(--surface-2)',borderRadius:'12px',padding:'10px'}}>
                  <div style={{display:'flex',gap:'8px',alignItems:'center'}}>
                    <input aria-label="Deduction name" value={d.name} placeholder="Name, e.g. Police Federation" onChange={e=>upd(d.id,{name:e.target.value})} style={{...S.inp,flex:'1 1 auto',minWidth:0,background:'var(--surface)',padding:'9px 11px',fontSize:'16px'}}/>
                    <div style={{position:'relative',flex:isWide&&!compact?'0 0 86px':'0 0 104px'}}>
                      <span style={{position:'absolute',left:'10px',top:'50%',transform:'translateY(-50%)',fontWeight:800,color:'var(--quiet)',fontSize:'14px'}}>£</span>
                      <input aria-label={`${d.name||'Deduction'} monthly amount`} inputMode="decimal" value={d.amount} placeholder="0.00" onChange={e=>{ const v=e.target.value.replace(/[^0-9.]/g,''); if (/^\d{0,6}(\.\d{0,2})?$/.test(v)) upd(d.id,{amount:v}); }} style={{...S.inp,background:'var(--surface)',padding:'9px 10px 9px 22px',fontSize:'16px',textAlign:'right'}}/>
                    </div>
                    <button type="button" aria-label={`Remove ${d.name||'deduction'}`} onClick={()=>save(list.filter(x=>x.id!==d.id))} style={{background:'none',border:'none',padding:'6px',cursor:'pointer',display:'flex',flexShrink:0}}><Ico n="x" s={15} c="var(--quiet)"/></button>
                  </div>
                  {/* Pay months it's taken: tap a month to skip it (opted out
                      of the insurance for a while, a savings holiday…). */}
                  <div style={{display:'grid',gridTemplateColumns:'repeat(6,minmax(0,1fr))',gap:'4px',marginTop:'8px'}}>
                    {PAY_PERIODS.map((p,pi)=>{ const off=(d.off||[]).includes(p.month); const past=pi<curIdx; return (
                      <button key={p.month} type="button" aria-pressed={!off} aria-label={`${p.month} pay: ${off?'not taken':'taken'}`} onClick={()=>upd(d.id,{off: off ? (d.off||[]).filter(m=>m!==p.month) : [...(d.off||[]),p.month]})}
                        style={{border:pi===curIdx?`1.5px solid ${BRASS}`:'1px solid var(--border-2)',borderRadius:'7px',padding:'5px 0',fontSize:'11px',fontWeight:800,cursor:'pointer',fontFamily:'inherit',background:off?'transparent':'var(--tint-green-2, var(--surface))',color:off?'var(--quiet)':'var(--text-green-deep)',textDecoration:off?'line-through':'none',opacity:past&&off?0.6:1}}>{p.short.slice(0,3)}</button>); })}
                  </div>
                  {(d.off||[]).length>0&&<div style={{fontSize:'10.5px',fontWeight:700,color:'var(--quiet)',marginTop:'5px'}}>Skipped: {PAY_PERIODS.filter(p=>(d.off||[]).includes(p.month)).map(p=>p.short.slice(0,3)).join(', ')}</div>}
                  {/* Amount changes: "from January pay it's £25" — later
                      months use the newest change on or before them. */}
                  {(d.changes||[]).map((c,ci)=>{
                    const setC = patch => upd(d.id,{changes:(d.changes||[]).map((x,k)=>k===ci?{...x,...patch}:x)});
                    return (
                      <div key={ci} style={{display:'flex',alignItems:'center',gap:'6px',marginTop:'8px'}}>
                        <span style={{fontSize:'12px',fontWeight:800,color:'var(--muted)',flexShrink:0}}>From</span>
                        <select aria-label="Change from pay month" value={c.from} onChange={e=>setC({from:e.target.value})} style={{...S.inp,flex:'1 1 auto',minWidth:0,background:'var(--surface)',padding:'8px 10px',fontSize:'14px'}}>
                          {PAY_PERIODS.map(p=><option key={p.month} value={p.month}>{p.short.slice(0,3)} pay</option>)}
                        </select>
                        <div style={{position:'relative',flex:'0 0 96px'}}>
                          <span style={{position:'absolute',left:'10px',top:'50%',transform:'translateY(-50%)',fontWeight:800,color:'var(--quiet)',fontSize:'14px'}}>£</span>
                          <input aria-label="New monthly amount" inputMode="decimal" value={c.amount} placeholder="0.00" onChange={e=>{ const v=e.target.value.replace(/[^0-9.]/g,''); if (/^\d{0,6}(\.\d{0,2})?$/.test(v)) setC({amount:v}); }} style={{...S.inp,background:'var(--surface)',padding:'8px 10px 8px 22px',fontSize:'16px',textAlign:'right'}}/>
                        </div>
                        <button type="button" aria-label="Remove amount change" onClick={()=>upd(d.id,{changes:(d.changes||[]).filter((_,k)=>k!==ci)})} style={{background:'none',border:'none',padding:'6px',cursor:'pointer',display:'flex',flexShrink:0}}><Ico n="x" s={14} c="var(--quiet)"/></button>
                      </div>);
                  })}
                  <button type="button" onClick={()=>upd(d.id,{changes:[...(d.changes||[]),{from:PAY_PERIODS[Math.min(11,Math.max(0,curIdx+1))].month,amount:d.amount||''}]})} style={{background:'none',border:'none',padding:'8px 0 0',fontSize:'12px',fontWeight:800,color:BRASS,cursor:'pointer',fontFamily:'inherit'}}>+ Change the amount from a month</button>
                  <div style={{display:'flex',gap:'4px',marginTop:'8px',background:'var(--surface)',borderRadius:'9px',padding:'3px'}}>
                    {[['after','After tax'],['before','Before tax & NI']].map(([k,l])=>(
                      <button key={k} type="button" onClick={()=>upd(d.id,{when:k})} aria-pressed={d.when===k} style={{flex:1,border:'none',borderRadius:'7px',padding:'6px 4px',fontSize:'11.5px',fontWeight:800,cursor:'pointer',fontFamily:'inherit',background:d.when===k?BRASS:'transparent',color:d.when===k?'#fff':'var(--muted)'}}>{l}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>}
            <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginTop:'10px'}}>
              {unused.map(n=><button key={n} type="button" onClick={()=>add(n)} style={{background:'var(--chip-bg)',border:'none',borderRadius:'999px',padding:'6px 11px',fontSize:'11.5px',fontWeight:800,color:'var(--ink)',cursor:'pointer',fontFamily:'inherit'}}>+ {n}</button>)}
              <button type="button" onClick={()=>add('')} style={{background:'none',border:`1.5px dashed ${BRASS}`,borderRadius:'999px',padding:'5px 11px',fontSize:'11.5px',fontWeight:800,color:BRASS,cursor:'pointer',fontFamily:'inherit'}}>+ Add your own</button>
            </div>
            {list.length>0&&<div style={{marginTop:'9px',fontSize:'10.5px',fontWeight:600,color:'var(--quiet)',lineHeight:1.5}}>Most deductions come off after tax. Choose "Before tax &amp; NI" for salary sacrifice schemes (e.g. Cycle2Work), which also lower your tax and NI.</div>}
            {(dirty || Date.now()-dedSavedAt<3000) && <div style={{display:'flex',alignItems:'center',gap:'8px',marginTop:'12px',paddingTop:'12px',borderTop:'1px solid var(--border-2)'}}>
              {dirty ? <>
                <span style={{flex:1,fontSize:'12px',fontWeight:700,color:'var(--text-amber-deep)'}}>Unsaved changes</span>
                <button type="button" onClick={()=>setDedDraft(null)} style={{background:'var(--surface)',color:'var(--muted)',border:'1px solid var(--border)',borderRadius:'10px',padding:'10px 14px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit'}}>Discard</button>
                <button type="button" onClick={commit} style={{background:BRASS,color:'#fff',border:'none',borderRadius:'10px',padding:'10px 18px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit'}}>Save deductions</button>
              </> : <span style={{flex:1,fontSize:'12px',fontWeight:800,color:'var(--text-green-deep)',display:'flex',alignItems:'center',gap:'6px'}}><Ico n="check" s={14} c="var(--text-green-deep)"/>Saved. Take-home updated.</span>}
            </div>}
            </>);
            if (dedModalOpen) dedModalContentRef.current = <>{cardHeader}<div style={{marginTop:'13px'}}>{cardBody}</div></>;
            return (<>
              <div ref={dedCardRef} style={{...S.card,scrollMarginTop:'12px'}}>{cardBody ? <div className="accordion-in">{cardBody}</div> : null}</div>
              {dedModalMounted && contentWrapRef.current && createPortal(
                <div ref={dedModalTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Monthly deductions" className={'modal-pop'+(dedModalOpen?'':' pop-out')} style={modalBoxStyle(S.card)}>{dedModalContentRef.current}</div>,
                contentWrapRef.current)}
            </>); })()}
          </>
        );
      })()}

      {/* ── Bulk input overtime ── for someone starting part-way through
           the year: one figure for overtime already paid instead of
           backdating every claim. Spread across the paydays it covers (see
           importedShares in lib/payroll.js). */}
      {page==='import'&&(()=>{
          const today = localDateStr();
          const taxYear = Number(getUKTaxYearStart(today).slice(0,4));
          const periods = generateFYPeriods(taxYear);
          const paydays = periods.map(p=>({ month:p.month, payDate:payDateOf(p) })).filter(p=>p.payDate<=today);
          const imp = settings.paidImport && Number(settings.paidImport.taxYear)===taxYear ? settings.paidImport : null;
          const dd = x => new Date(x+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'});
          const monthOnly = m => m.split(' ')[0];
          const covered = upTo => paydays.filter(p=>p.payDate<=upTo);
          const field = {width:'100%',boxSizing:'border-box',padding:'11px 12px',borderRadius:'11px',border:'1px solid var(--border)',background:'var(--surface-2)',color:'var(--ink)',fontFamily:'inherit',fontWeight:700,fontSize:'16px'};
          const startEdit = () => { setImpAmount(imp ? String(imp.amount) : ''); setImpBasis(imp ? imp.basis : 'gross'); setImpUpTo(imp ? imp.upTo : (paydays[paydays.length-1]?.payDate || '')); setImpOpen(true); };
          const amt = parseFloat(String(impAmount).replace(/[£,\s]/g,''));
          const valid = amt > 0 && impUpTo;
          const save = () => {
            if (!valid) return;
            const gross = impBasis==='gross' ? Math.round(amt*100)/100 : grossForImportedNet({ periods, entries, settings, net: amt, upTo: impUpTo, taxYear });
            saveSett({ ...settings, paidImport: { taxYear, amount: Math.round(amt*100)/100, basis: impBasis, gross, upTo: impUpTo } });
            setImpOpen(false);
          };
          const hasPayPoint = !!(settings.rank && settings.service);
          const cardHeader = (
            <button onClick={()=>{ if(isWide){setDedExpanded(false);setConfigExpanded(false);setTaxImpactExpanded(false);setFinancialYearsExpanded(false);setExportDataExpanded(false);setDataManagementExpanded(false);} setImportExpanded(v=>!v); }} className="tap-row" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',width:'100%',background:'none',border:'none',padding:0,textAlign:'left',fontFamily:'inherit',marginBottom:(importExpanded&&!isWide)?'11px':0,cursor:'pointer'}}>
              <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
                <div style={{background:'var(--tint-green)',padding:isWide?'11px':'9px',borderRadius:'13px'}}><Ico n="dl" s={isWide?21:17} c="#059669"/></div>
                <div><div style={{fontWeight:900,fontSize:'14px',color:'var(--ink)'}}>Bulk input overtime</div><div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>{imp ? `${fmtGBP(imp.amount)} ${imp.basis} already paid this tax year` : 'Overtime already paid this tax year, in one go'}</div></div>
              </div>
              <span style={{display:'flex',alignItems:'center',gap:'3px',flexShrink:0}}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{transition:'transform 0.35s cubic-bezier(.65,0,.35,1)',transform:importExpanded?'rotate(180deg)':'rotate(0deg)'}}><polyline points="6 9 12 15 18 9"/></svg>
              </span>
            </button>
          );
          const cardBody = importExpanded && (
            <>
              <div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',lineHeight:1.55}}>Starting part-way through the year? Enter the overtime and PA you've already been paid as one total, instead of backdating every claim.</div>
              {!hasPayPoint ? (
                <div style={{marginTop:'10px',fontSize:'12px',fontWeight:700,color:'var(--text-red-deep)'}}>Set your rank and pay point first (Config, rates &amp; pay scales), so tax can be worked out.</div>
              ) : !paydays.length ? (
                <div style={{marginTop:'10px',fontSize:'12px',fontWeight:700,color:'var(--muted)'}}>No paydays have passed yet this tax year.</div>
              ) : (<>
              {!impOpen && imp && (
                <div style={{marginTop:'10px',background:'var(--surface-2)',borderRadius:'11px',padding:'11px 12px'}}>
                  <div style={{fontSize:'13px',fontWeight:800,color:'var(--ink)'}}>{fmtGBP(imp.amount)} {imp.basis}{imp.basis==='net'?<span style={{fontWeight:600,color:'var(--muted)'}}> (≈ {fmtGBP(imp.gross)} gross)</span>:null}</div>
                  <div style={{fontSize:'11.5px',fontWeight:600,color:'var(--muted)',marginTop:'3px'}}>Spread across {covered(imp.upTo).length} payday{covered(imp.upTo).length!==1?'s':''}: April to {monthOnly(covered(imp.upTo).slice(-1)[0]?.month||'')} pay</div>
                  <div style={{display:'flex',gap:'14px',marginTop:'8px'}}>
                    <button onClick={startEdit} style={{background:'none',border:'none',padding:0,fontSize:'12px',fontWeight:800,color:BRASS,cursor:'pointer',fontFamily:'inherit'}}>Edit</button>
                    <button onClick={()=>{ const { paidImport, ...rest } = settings; saveSett(rest); }} style={{background:'none',border:'none',padding:0,fontSize:'12px',fontWeight:800,color:'var(--text-red-deep)',cursor:'pointer',fontFamily:'inherit'}}>Remove</button>
                  </div>
                </div>
              )}
              {!impOpen && !imp && (
                <button onClick={startEdit} style={{marginTop:'10px',width:'100%',background:'var(--surface-2)',color:'var(--ink)',border:'1px dashed var(--border)',borderRadius:'11px',padding:'11px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit'}}>Add overtime already paid</button>
              )}
              {impOpen && (
                <div style={{marginTop:'10px',display:'flex',flexDirection:'column',gap:'10px'}}>
                  <div>
                    <div style={{fontSize:'11px',fontWeight:800,color:'var(--muted)',marginBottom:'5px'}}>Overtime &amp; PA paid so far this tax year</div>
                    <div style={{display:'flex',gap:'8px'}}>
                      <input inputMode="decimal" aria-label="Amount already paid" placeholder="£0.00" value={impAmount} onChange={e=>setImpAmount(e.target.value)} style={{...field,flex:1,minWidth:0,fontFamily:MONO}}/>
                      <div role="group" aria-label="Gross or net" style={{display:'flex',background:'var(--chip-bg)',borderRadius:'11px',padding:'3px',flexShrink:0}}>
                        {['gross','net'].map(b=>(
                          <button key={b} type="button" aria-pressed={impBasis===b} onClick={()=>setImpBasis(b)} style={{border:'none',borderRadius:'9px',padding:'0 14px',fontFamily:'inherit',fontWeight:800,fontSize:'13px',cursor:'pointer',background:impBasis===b?BRASS:'transparent',color:impBasis===b?'#fff':'var(--muted)',textTransform:'capitalize'}}>{b}</button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div>
                    <div style={{fontSize:'11px',fontWeight:800,color:'var(--muted)',marginBottom:'5px'}}>Covers April pay up to</div>
                    <AppSelect aria-label="Covers April pay up to" value={impUpTo} onChange={e=>setImpUpTo(e.target.value)} style={{...field,appearance:'auto'}}>
                      {paydays.map(p=><option key={p.payDate} value={p.payDate}>{p.month} pay ({dd(p.payDate)})</option>)}
                    </AppSelect>
                  </div>
                  <div style={{fontSize:'11.5px',fontWeight:600,color:'var(--muted)',lineHeight:1.5}}>
                    {impBasis==='net' ? 'Take-home from your bank statements; the app works out the gross. ' : 'The gross figure from your payslips. '}
                    It's spread evenly across those paydays and counts towards your totals and tax. Don't include anything you've also logged as shifts.
                  </div>
                  <div style={{display:'flex',gap:'8px'}}>
                    <button disabled={!valid} onClick={save} style={{flex:1,background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'11px',fontWeight:800,fontSize:'13px',cursor:valid?'pointer':'default',opacity:valid?1:0.5,fontFamily:'inherit'}}>Save</button>
                    <button onClick={()=>setImpOpen(false)} style={{background:'var(--surface)',color:'var(--muted)',border:'1px solid var(--border)',borderRadius:'11px',padding:'11px 16px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit'}}>Cancel</button>
                  </div>
                </div>
              )}
              </>)}
            </>
          );
          if (importModalOpen) importModalContentRef.current = <>{cardHeader}<div style={{marginTop:'11px'}}>{cardBody}</div></>;
          return (
            <>
              <div style={S.card}>
                {cardBody ? <div className="accordion-in">{cardBody}</div> : null}
              </div>
              {importModalMounted && contentWrapRef.current && createPortal(
                <div ref={importModalTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Bulk input overtime" className={'modal-pop'+(importModalOpen?'':' pop-out')} style={modalBoxStyle(S.card)}>{importModalContentRef.current}</div>,
                contentWrapRef.current
              )}
            </>
          );
      })()}

      {/* ── Tax & 100K+ Calculator — Actual (YTD) and Forecast (full year), side by side ── */}
      {page==='taxcalc'&&settings.rank&&settings.service&&taxView&&(()=>{
        // Both columns come straight from the monthly payslips (see taxView
        // in App.jsx): Actual = the paydays so far this tax year, Forecast =
        // all twelve. Tax and NI are worked out the way payroll does; the
        // £100k taper isn't applied in the month, so its extra tax is shown
        // on its own as what's likely to be collected later.
        const A = taxView.actual, F = taxView.forecast;
        const ytd = A.gross, proj = F.gross;
        const overA = A.over, overF = F.over;
        const pensionA = { amount:A.pension, rate:A.pensionRate }, pensionF = { amount:F.pension, rate:F.pensionRate };
        const pensionablePayA = A.pensionable, pensionablePayF = F.pensionable;
        const taxableYTD = A.taxable, taxableGrossF = F.taxable;
        const annualisedFromYTD = A.runRate;
        const paRemainingA = A.allowanceLeft, paRemainingF = F.allowanceLeft;
        const paLostProRatedA = A.allowanceLostSoFar, paLostF = F.allowanceLostSoFar;
        const extraTaxA = A.extraTax, extraTaxF = F.extraTax;
        const breakdownA = A.breakdown, breakdownF = F.breakdown;
        const niA = A.ni, niF = F.ni, netA = A.net, netF = F.net;

        const over = overA || overF; // header icon reflects risk from either view

        const col = (label, value) => (
          <div style={{background:'var(--surface-2)',borderRadius:'11px',padding:'10px',textAlign:'center'}}>
            <div style={{fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'3px'}}>{label}</div>
            <div style={{fontFamily:MONO,fontSize:'13px',fontWeight:600,color:'var(--ink)'}}>{value}</div>
          </div>
        );

        const cardHeader = (
          <button onClick={()=>{ if(isWide){setDedExpanded(false);setConfigExpanded(false);setFinancialYearsExpanded(false);setExportDataExpanded(false);setDataManagementExpanded(false);setImportExpanded(false);} setTaxImpactExpanded(v=>!v); }} className="tap-row" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',width:'100%',background:'none',border:'none',padding:0,textAlign:'left',fontFamily:'inherit',marginBottom:(taxImpactExpanded&&!isWide)?'12px':0,cursor:'pointer'}}>
            <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
              <div style={{background:over?'var(--tint-red)':'var(--tint-green)',padding:isWide?'11px':'9px',borderRadius:'11px'}}><Ico n="calc" s={isWide?21:17} c={over?'#dc2626':'#059669'}/></div>
              <div><div style={{fontWeight:900,fontSize:'14px',color:'var(--ink)'}}>Tax &amp; £100k+ calculator</div><div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>Your tax band and the £100k taper</div></div>
            </div>
            <span style={{display:'flex',alignItems:'center',gap:'3px',flexShrink:0}}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{transition:'transform 0.35s cubic-bezier(.65,0,.35,1)',transform:taxImpactExpanded?'rotate(180deg)':'rotate(0deg)'}}><polyline points="6 9 12 15 18 9"/></svg>
            </span>
          </button>
        );
        const cardBody = taxImpactExpanded&&(
              <>
                <div style={{display:'flex',alignItems:'flex-start',gap:'8px',marginBottom:'13px'}}>
                  <Ico n="shield" s={13} c="#94a3b8"/>
                  <span style={{fontSize:'11px',fontWeight:600,color:'var(--muted)',lineHeight:1.5}}>Worked out the way payroll does: tax code 1257L, month by month, with NI on each month's pay. Above £100k payroll keeps giving you the full tax-free allowance; Extra Tax is what's likely to be collected later.</span>
                </div>
                <button onClick={()=>setTaxPrintOpen(true)} style={{width:'100%',marginBottom:'13px',background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'11px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'7px'}}><Ico n="dl" s={14} c="#fff"/> Print or save as PDF</button>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'8px'}}>
                  <div style={{fontSize:'10px',fontWeight:900,color:overA?'#dc2626':'#059669',textTransform:'uppercase',letterSpacing:'0.06em',textAlign:'center',background:overA?'var(--tint-red)':'var(--tint-green)',borderRadius:'8px',padding:'5px 0'}}>Actual (YTD)</div>
                  <div style={{fontSize:'10px',fontWeight:900,color:overF?'#dc2626':'#059669',textTransform:'uppercase',letterSpacing:'0.06em',textAlign:'center',background:overF?'var(--tint-red)':'var(--tint-green)',borderRadius:'8px',padding:'5px 0'}}>Forecast</div>
                </div>

                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'8px'}}>
                  {col('Gross', fmtGBP(ytd))}
                  {col('Gross', fmtGBP(proj))}
                </div>

                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'8px'}}>
                  <div style={{background:'var(--tint-blue)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'10px',textAlign:'center'}}>
                    <div style={{fontSize:'10px',fontWeight:900,color:'#2563eb',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'3px'}}>Pension ({(pensionA.rate*100).toFixed(2)}%)</div>
                    <div style={{fontFamily:MONO,fontSize:'12px',fontWeight:600,color:'var(--text-blue-deep)'}}>−{fmtGBP(pensionA.amount)}</div>
                  </div>
                  <div style={{background:'var(--tint-blue)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'10px',textAlign:'center'}}>
                    <div style={{fontSize:'10px',fontWeight:900,color:'#2563eb',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'3px'}}>Pension ({(pensionF.rate*100).toFixed(2)}%)</div>
                    <div style={{fontFamily:MONO,fontSize:'12px',fontWeight:600,color:'var(--text-blue-deep)'}}>−{fmtGBP(pensionF.amount)}</div>
                  </div>
                </div>

                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'8px'}}>
                  {col('Personal allowance remaining', fmtGBP(paRemainingA))}
                  {col('Personal allowance remaining', fmtGBP(paRemainingF))}
                </div>

                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'8px'}}>
                  <div style={{background:overA?'var(--tint-red)':'var(--tint-green)',border:`1px solid ${overA?'var(--border-2)':'var(--border-2)'}`,borderRadius:'11px',padding:'11px 10px',textAlign:'center'}}>
                    <div style={{fontSize:'10px',fontWeight:900,color:overA?'var(--text-red-deep)':'var(--text-green-deep)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'3px'}}>Extra Tax</div>
                    <div style={{fontFamily:MONO,fontSize:'16px',fontWeight:600,color:overA?'var(--text-red-deep)':'var(--text-green-deep)'}}>{fmtGBP(extraTaxA)}</div>
                  </div>
                  <div style={{background:overF?'var(--tint-red)':'var(--tint-green)',border:`1px solid ${overF?'var(--border-2)':'var(--border-2)'}`,borderRadius:'11px',padding:'11px 10px',textAlign:'center'}}>
                    <div style={{fontSize:'10px',fontWeight:900,color:overF?'var(--text-red-deep)':'var(--text-green-deep)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'3px'}}>Extra Tax</div>
                    <div style={{fontFamily:MONO,fontSize:'16px',fontWeight:600,color:overF?'var(--text-red-deep)':'var(--text-green-deep)'}}>{fmtGBP(extraTaxF)}</div>
                  </div>
                </div>

                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px'}}>
                  <button onClick={()=>{ setTaxCalcActualDetailOpen(v=>!v); setTaxCalcForecastDetailOpen(false); }} style={{background:overA?'var(--tint-red)':'var(--tint-green)',border:`1px solid ${overA?'var(--border-2)':'var(--border-2)'}`,borderRadius:'11px',padding:'10px',width:'100%',textAlign:'left',fontFamily:'inherit',cursor:'pointer'}}>
                    <div style={{fontSize:'10px',fontWeight:900,color:overA?'var(--text-red-deep)':'var(--text-green-deep)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'6px'}}>Calculations</div>
                    {overA ? (
                      <div style={{fontSize:'9.5px',color:'var(--text-red-deep)',lineHeight:1.7}}>
                        Run-rate: {fmtGBP(annualisedFromYTD)}/yr<br/>
                        {fmtGBP(annualisedFromYTD-100000)} over £100k<br/>
                        → {fmtGBP(paLostProRatedA)} allowance used so far<br/>
                        {paLostProRatedA>0.005 ? <>→ at {((extraTaxA/paLostProRatedA)*100).toFixed(1)}% = {fmtGBP(extraTaxA)}</> : <>→ no extra tax yet</>}
                      </div>
                    ) : (
                      <div style={{fontSize:'9.5px',color:'var(--text-green-deep)',lineHeight:1.7}}>Under £100k so far this year (after pension) — no allowance used yet.</div>
                    )}
                    <div style={{fontSize:'10.5px',fontWeight:800,color:overA?'#dc2626':'#059669',marginTop:'8px',textAlign:'center'}}>{taxCalcActualDetailOpen?'Showing full breakdown below':'Full breakdown ›'}</div>
                  </button>
                  <button onClick={()=>{ setTaxCalcForecastDetailOpen(v=>!v); setTaxCalcActualDetailOpen(false); }} style={{background:overF?'var(--tint-red)':'var(--tint-green)',border:`1px solid ${overF?'var(--border-2)':'var(--border-2)'}`,borderRadius:'11px',padding:'10px',width:'100%',textAlign:'left',fontFamily:'inherit',cursor:'pointer'}}>
                    <div style={{fontSize:'10px',fontWeight:900,color:overF?'var(--text-red-deep)':'var(--text-green-deep)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'6px'}}>Calculations</div>
                    {overF ? (
                      <div style={{fontSize:'9.5px',color:'var(--text-red-deep)',lineHeight:1.7}}>
                        {fmtGBP(taxableGrossF)} taxable (after pension)<br/>
                        {fmtGBP(taxableGrossF-100000)} over £100k<br/>
                        → {fmtGBP(paLostF)} allowance lost<br/>
                        {paLostF>0.005 ? <>→ at {((extraTaxF/paLostF)*100).toFixed(1)}% = {fmtGBP(extraTaxF)}</> : <>→ no extra tax yet</>}
                      </div>
                    ) : (
                      <div style={{fontSize:'9.5px',color:'var(--text-green-deep)',lineHeight:1.7}}>Projected to stay under £100k (after pension) — {fmtGBP(100000-taxableGrossF)} of headroom at this pace.</div>
                    )}
                    <div style={{fontSize:'10.5px',fontWeight:800,color:overF?'#dc2626':'#059669',marginTop:'8px',textAlign:'center'}}>{taxCalcForecastDetailOpen?'Showing full breakdown below':'Full breakdown ›'}</div>
                  </button>
                </div>

                {taxCalcActualDetailOpen&&(A.months>0 ? <TaxWorkings v={A} kind="ytd" BRASS={BRASS} onClose={()=>setTaxCalcActualDetailOpen(false)}/> : <div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',padding:'10px 12px',background:'var(--surface-2)',borderRadius:'10px',marginTop:'8px'}}>No paydays yet this tax year, so there's no tax to show so far. The first is in April.</div>)}
                {taxCalcForecastDetailOpen&&<TaxWorkings v={F} kind="year" BRASS={BRASS} onClose={()=>setTaxCalcForecastDetailOpen(false)}/>}

                <div style={{fontSize:'9.5px',color:'var(--quiet)',lineHeight:1.5,marginTop:'10px'}}>Based on your pay rates for each payday this tax year. Pension figures follow the 2015 Police Pension Scheme (England & Wales) rates from 1 April 2026. Please check anything you rely on, and if need be, consult an accountant, HMRC or your pension provider.</div>
              </>
            );
        if (taxModalOpen) taxModalContentRef.current = <>{cardHeader}<div style={{marginTop:'12px'}}>{cardBody}</div></>;

        // Printable summary — same underlying numbers as the on-screen
        // breakdown above, laid out for a full printed page instead of a
        // compact card. Portaled straight to document.body (bypassing
        // <main>'s own no-print) rather than nested inside this component's
        // usual tree, so it's the only thing left visible once the global
        // @media print rule hides everything else.
        const printRow = (label, value, opts={}) => (
          <div style={{display:'flex',justifyContent:'space-between',padding:'8px 0',borderBottom: opts.noBorder?'none':'1px solid #e2e8f0'}}>
            <span style={{fontSize:'13px',fontWeight:opts.bold?800:600,color:opts.bold?'#0f172a':'#475569'}}>{label}</span>
            <span style={{fontFamily:MONO,fontSize:'13px',fontWeight:600,color:opts.bold?'#0f172a':'#0f172a'}}>{value}</span>
          </div>
        );
        const printSection = (title, over, gross, pension, pensionRate, pensionablePay, taxable, pa, breakdown, ni, net, extraTax, paRemaining) => (
          <div style={{marginBottom:'28px',pageBreakInside:'avoid'}}>
            <div style={{fontSize:'15px',fontWeight:800,color:'#0f172a',marginBottom:'10px',borderBottom:'2px solid #0f172a',paddingBottom:'6px'}}>{title}</div>
            {printRow('Gross', fmtGBP(gross))}
            {printRow(`Pension Contribution (${(pensionRate*100).toFixed(2)}% of ${fmtGBP(pensionablePay)} pensionable pay)`, '−'+fmtGBP(pension))}
            {printRow('Taxable Gross', fmtGBP(taxable))}
            {printRow('Tax-free pay (1257L)', fmtGBP(pa))}
            {printRow(`Basic Rate (20% on ${fmtGBP(breakdown.basicAmt)})`, fmtGBP(breakdown.basicTax))}
            {printRow(`Higher Rate (40% on ${fmtGBP(breakdown.higherAmt)})`, fmtGBP(breakdown.higherTax))}
            {breakdown.additionalAmt>0 && printRow(`Additional Rate (45% on ${fmtGBP(breakdown.additionalAmt)})`, fmtGBP(breakdown.additionalTax))}
            {printRow('Total Income Tax', fmtGBP(breakdown.totalTax), {bold:true})}
            {printRow('National Insurance', fmtGBP(ni))}
            {printRow('Net pay', fmtGBP(net), {bold:true, noBorder:true})}
            <div style={{marginTop:'12px',fontSize:'12px',color: over?'#dc2626':'#059669',fontWeight:700}}>
              {over
                ? `Over the £100k taper threshold — ${fmtGBP(extraTax)} extra tax from ${fmtGBP(paRemaining===12570?0:12570-paRemaining)} of Personal Allowance lost, ${fmtGBP(paRemaining)} remaining.`
                : `Under the £100k taper threshold — full £${paRemaining.toLocaleString()} Personal Allowance retained.`}
            </div>
          </div>
        );

        return (
          <>
            <div ref={taxImpactCardRef} style={S.card}>
              {cardBody ? <div className="accordion-in">{cardBody}</div> : null}
            </div>
            {taxModalMounted && contentWrapRef.current && createPortal(
              <div ref={taxModalTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Tax & £100k+ calculator" className={'modal-pop'+(taxModalOpen?'':' pop-out')} style={modalBoxStyle(S.card)}>{taxModalContentRef.current}</div>,
              contentWrapRef.current
            )}
            {taxPrintOpen && createPortal(
              <div className="payslip-print-area" style={{position:'fixed',inset:0,background:'#fff',zIndex:80,overflowY:'auto',padding:'20px',paddingTop:'calc(20px + env(safe-area-inset-top))'}}>
                <div className="no-print" style={{display:'flex',gap:'8px',marginBottom:'18px',maxWidth:'640px',margin:'0 auto 18px'}}>
                  <button onClick={()=>setTaxPrintOpen(false)} aria-label="Back" style={{background:'#f1f5f9',border:'none',borderRadius:'11px',padding:'12px 16px',fontWeight:800,fontSize:'12px',cursor:'pointer',fontFamily:'inherit',color:'#0f172a'}}><Ico n="back" s={13} c="#0f172a"/></button>
                  <button onClick={()=>window.print()} style={{flex:1,background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'12px',fontWeight:800,fontSize:'13px',cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'7px'}}><Ico n="dl" s={14} c="#fff"/> Print or save as PDF</button>
                </div>
                <div className="payslip-print-doc" style={{maxWidth:'640px',margin:'0 auto',background:'#fff'}}>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',marginBottom:'6px'}}>
                    <div style={{fontSize:'20px',fontWeight:900,color:'#0f172a'}}>Tax &amp; 100K+ Calculator</div>
                    <div style={{fontSize:'11px',color:'#64748b',fontWeight:600}}>Generated {new Date().toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}).replace(/\bSep\b/,'Sept')}</div>
                  </div>
                  <div style={{fontSize:'11px',color:'#64748b',marginBottom:'22px',lineHeight:1.5}}>Tax and National Insurance worked out the way payroll does (tax code 1257L, month by month). Pension figures follow the 2015 Police Pension Scheme (England &amp; Wales) rates effective 1 April 2026. Estimates only — please consult an accountant, HMRC, or your pension provider for anything you intend to rely on.</div>
                  {printSection('Actual — Year to Date', overA, ytd, pensionA.amount, pensionA.rate, pensionablePayA, taxableYTD, breakdownA.freePay, breakdownA, niA, netA, extraTaxA, paRemainingA)}
                  {printSection('Forecast — Full Year', overF, proj, pensionF.amount, pensionF.rate, pensionablePayF, taxableGrossF, breakdownF.freePay, breakdownF, niF, netF, extraTaxF, paRemainingF)}
                </div>
              </div>,
              document.body
            )}
          </>
        );
      })()}

      {page==='payslips'&&settings.rank&&settings.service&&<ExpectedPayslips alwaysOpen payYear={payYear} settings={settings} saveSett={saveSett} currPeriodIdx={currPeriodIdx} S={S} MONO={MONO} BRASS={BRASS} isWide={isWide && !compact}/>}


      {/* ── Financial Years — generated calendar, every past year with data is browsable ── */}
      {page==='archive'&&(()=>{
        const cardHeader = (
          <button onClick={()=>{ if(isWide){setDedExpanded(false);setConfigExpanded(false);setTaxImpactExpanded(false);setExportDataExpanded(false);setDataManagementExpanded(false);setImportExpanded(false);} setFinancialYearsExpanded(v=>!v); }} className="tap-row" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',width:'100%',background:'none',border:'none',padding:0,textAlign:'left',fontFamily:'inherit',marginBottom:(financialYearsExpanded&&!isWide)?'11px':0,cursor:'pointer'}}>
            <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
              <div style={{background:'var(--tint-blue)',padding:isWide?'11px':'9px',borderRadius:'13px'}}><Ico n="cal" s={isWide?21:17} c="#2563eb"/></div>
              <div><div style={{fontWeight:900,fontSize:'14px',color:'var(--ink)'}}>Archived tax years</div><div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>Past tax years</div></div>
            </div>
            <span style={{display:'flex',alignItems:'center',gap:'3px',flexShrink:0}}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{transition:'transform 0.35s cubic-bezier(.65,0,.35,1)',transform:financialYearsExpanded?'rotate(180deg)':'rotate(0deg)'}}><polyline points="6 9 12 15 18 9"/></svg>
            </span>
          </button>
        );
        const cardBody = financialYearsExpanded&&(
          <>
            <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
              {[CURRENT_FY_YEAR, ...yearsWithData].map(y=>{
                const yPeriods = generateFYPeriods(y);
                const isCurrent = y===CURRENT_FY_YEAR;
                const label = `${y}/${(y+1).toString().slice(-2)}`;
                return (
                  <div key={y} onClick={()=>{ if(!isCurrent){ setArchiveExpandedPeriod(null); setFySummaryPrintMode(false); setFySummaryYear(y); } }} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 14px',borderRadius:'12px',background:isCurrent?'var(--tint-brass)':'var(--surface-2)',border:isCurrent?`2px solid ${BRASS}`:'1px solid var(--border-2)',cursor:isCurrent?'default':'pointer'}}>
                    <div>
                      <div style={{fontWeight:800,fontSize:'13px',color:'var(--ink)'}}>{label}</div>
                      <div style={{fontSize:'10px',color:'var(--quiet)',marginTop:'1px'}}>{yPeriods[0].month} – {yPeriods[11].month}</div>
                    </div>
                    {isCurrent
                      ? <span style={{fontSize:'9px',fontWeight:900,textTransform:'uppercase',letterSpacing:'0.06em',padding:'1px 6px',borderRadius:'999px',background:BRASS,color:'#fff'}}>This year</span>
                      : <Ico n="cR" s={14} c="#94a3b8"/>}
                  </div>
                );
              })}
              {yearsWithData.length===0&&<div style={{fontSize:'10.5px',color:'var(--quiet)',textAlign:'center',padding:'6px 0'}}>Past years will appear here once you have entries from before this tax year.</div>}
            </div>
            <div style={{fontSize:'9.5px',color:'var(--quiet)',textAlign:'center',marginTop:'10px',lineHeight:1.5}}>Dates follow your pay pattern (4-5-4 weeks, 52 weeks a year). The cloud keeps this year and the last 2; your device keeps everything.</div>
          </>
        );
        if (fyModalOpen) fyModalContentRef.current = <>{cardHeader}<div style={{marginTop:'11px'}}>{cardBody}</div></>;
        return (
          <>
            <div style={S.card}>
              {cardBody ? <div className="accordion-in">{cardBody}</div> : null}
            </div>
            {fyModalMounted && contentWrapRef.current && createPortal(
              <div ref={fyModalTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Archived tax years" className={'modal-pop'+(fyModalOpen?'':' pop-out')} style={modalBoxStyle(S.card)}>{fyModalContentRef.current}</div>,
              contentWrapRef.current
            )}
          </>
        );
      })()}

      {/* ── Export to spreadsheet — separate from backup ── */}
      {page==='export'&&(()=>{
        const cardHeader = (
          <button onClick={()=>{ if(isWide){setDedExpanded(false);setConfigExpanded(false);setTaxImpactExpanded(false);setFinancialYearsExpanded(false);setDataManagementExpanded(false);setImportExpanded(false);} setExportDataExpanded(v=>!v); }} className="tap-row" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',width:'100%',background:'none',border:'none',padding:0,textAlign:'left',fontFamily:'inherit',marginBottom:(exportDataExpanded&&!isWide)?'11px':0,cursor:'pointer'}}>
            <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
              <div style={{background:'var(--tint-amber)',padding:isWide?'11px':'9px',borderRadius:'13px'}}><Ico n="share" s={isWide?21:17} c="#d97706"/></div>
              <div><div style={{fontWeight:900,fontSize:'14px',color:'var(--ink)'}}>Reports &amp; export</div><div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>Payslip, year summary, PDF or spreadsheet</div></div>
            </div>
            <span style={{display:'flex',alignItems:'center',gap:'3px',flexShrink:0}}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{transition:'transform 0.35s cubic-bezier(.65,0,.35,1)',transform:exportDataExpanded?'rotate(180deg)':'rotate(0deg)'}}><polyline points="6 9 12 15 18 9"/></svg>
            </span>
          </button>
        );
        const cardBody = exportDataExpanded&&(
          <>
            <button onClick={()=>{setExportFormat(null);setPayslipMode('period');setPayslipPeriodIdx(currPeriodIdx>=0?currPeriodIdx:0);setPayslipFYYear(CURRENT_FY_YEAR);setPayslipModalOpen(true);}} disabled={entries.length===0} style={{width:'100%',padding:'12px',background: entries.length===0 ? 'var(--chip-bg)' : BRASS,border:'none',borderRadius:'11px',color: entries.length===0 ? 'var(--quiet)' : '#fff',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor: entries.length===0 ? 'default' : 'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:'7px'}}><Ico n="share" s={14} c={entries.length===0?'var(--quiet)':'#fff'}/> Export to PDF or spreadsheet</button>
            {entries.length===0&&<div style={{fontSize:'10px',color:'var(--quiet)',textAlign:'center',marginTop:'8px',fontWeight:600}}>Log a shift first to enable export</div>}
            <div style={{fontSize:'9.5px',color:'var(--quiet)',textAlign:'center',marginTop:'8px',lineHeight:1.5}}>The cloud keeps this year and the last 2; your device keeps everything.</div>
          </>
        );
        if (exportModalOpen) exportModalContentRef.current = <>{cardHeader}<div style={{marginTop:'11px'}}>{cardBody}</div></>;
        return (
          <>
            <div style={S.card}>
              {cardBody ? <div className="accordion-in">{cardBody}</div> : null}
            </div>
            {exportModalMounted && contentWrapRef.current && createPortal(
              <div ref={exportModalTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Reports & export" className={'modal-pop'+(exportModalOpen?'':' pop-out')} style={modalBoxStyle(S.card)}>{exportModalContentRef.current}</div>,
              contentWrapRef.current
            )}
          </>
        );
      })()}

      {/* ── Account & Data Management — merged into one card, keeping
           Data Management's dark styling throughout (including the
           Delete Account section, restyled from its old light-card
           look to match the same dark-theme conventions Wipe All
           Data's own confirm flow already uses). One shared expand
           toggle now, not two. ── */}
      {page==='account'&&(()=>{
        const acctBase = {background:'var(--surface)',borderRadius:'18px',padding:S.card.padding,boxShadow:'0 1px 6px rgba(0,0,0,0.05)',border:'1px solid var(--border-2)',marginBottom:'10px',position:'relative',overflow:'hidden'};
        const cardHeader = (
          <button onClick={()=>{ if(isWide){setDedExpanded(false);setConfigExpanded(false);setTaxImpactExpanded(false);setFinancialYearsExpanded(false);setExportDataExpanded(false);setImportExpanded(false);} setDataManagementExpanded(v=>!v); }} className="tap-row" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'8px',width:'100%',background:'none',border:'none',padding:0,textAlign:'left',fontFamily:'inherit',cursor:'pointer',marginBottom:(dataManagementExpanded&&!isWide)?'13px':0}}>
            <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
              <div style={{background:'var(--tint-blue)',padding:isWide?'11px':'9px',borderRadius:'13px'}}><Ico n="user" s={isWide?21:17} c="#2563eb"/></div>
              <div><div style={{fontWeight:900,fontSize:'14px',color:'var(--ink)'}}>Account &amp; data</div><div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>Sign-in, backup, restore, wipe data</div></div>
            </div>
            <span style={{display:'flex',alignItems:'center',gap:'3px',flexShrink:0}}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{transition:'transform 0.35s cubic-bezier(.65,0,.35,1)',transform:dataManagementExpanded?'rotate(180deg)':'rotate(0deg)'}}><polyline points="6 9 12 15 18 9"/></svg>
            </span>
          </button>
        );
        const cardBody = dataManagementExpanded&&(
          <div>
            {session&&<div style={{fontSize:'12px',color:'var(--ink)',fontWeight:700,marginBottom:'11px'}}>Signed in as {session.user?.email}</div>}

            {session&&(
              <div style={{marginBottom:'11px'}}>
                {!changePwMounted ? (
                  <button onClick={()=>setChangePwOpen(true)} style={{width:'100%',padding:'10px',background:'var(--surface)',border:'1.5px solid var(--border)',borderRadius:'11px',color:'var(--ink)',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}><Ico n="lock" s={13} c="var(--muted)"/> Change password</button>
                ) : (
                  <div className={'alert-pop'+(changePwOpen?'':' pop-out')} style={{background:'var(--surface)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'12px'}}>
                    <div style={{fontSize:'11px',color:'var(--muted)',lineHeight:1.5,fontWeight:600,marginBottom:'10px'}}>Choose a new password for your account.</div>
                    <input
                      type="password" placeholder="New password (at least 8 characters)" autoComplete="new-password"
                      value={newPw} onChange={e=>setNewPw(e.target.value)}
                      style={{width:'100%',background:'var(--surface-2)',border:'1px solid var(--border)',padding:'11px 12px',borderRadius:'12px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',boxSizing:'border-box',color:'var(--ink)',marginBottom:'8px'}}
                    />
                    <input
                      type="password" placeholder="Confirm new password" autoComplete="new-password"
                      value={newPw2} onChange={e=>setNewPw2(e.target.value)}
                      style={{width:'100%',background:'var(--surface-2)',border:'1px solid var(--border)',padding:'11px 12px',borderRadius:'12px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',boxSizing:'border-box',color:'var(--ink)',marginBottom:'8px'}}
                    />
                    {changePwError && <div style={{fontSize:'11.5px',color:'var(--text-red-deep)',fontWeight:700,marginBottom:'8px'}}>{changePwError}</div>}
                    <div style={{display:'flex',gap:'6px'}}>
                      <button onClick={handleChangePassword} disabled={changingPw} style={{flex:1,padding:'9px',background:BRASS,border:'none',borderRadius:'9px',color:'#fff',fontWeight:800,fontSize:'12.5px',fontFamily:'inherit',cursor:changingPw?'not-allowed':'pointer',opacity:changingPw?0.45:1}}>{changingPw?'Saving…':'Save new password'}</button>
                      <button onClick={()=>{ setChangePwOpen(false); setNewPw(''); setNewPw2(''); setChangePwError(''); }} disabled={changingPw} style={{flex:1,padding:'9px',background:'transparent',border:'1px solid var(--border)',borderRadius:'9px',color:'var(--muted)',fontWeight:700,fontSize:'12.5px',fontFamily:'inherit',cursor:'pointer'}}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Backup and Restore each say what they do; Wipe all data sits
                apart at the bottom with a sentence on what it removes. The
                actions and their confirmations are unchanged. */}
            <div style={{fontSize:'12px',color:'var(--muted)',marginBottom:'11px',lineHeight:1.5}}>{session?'Your data syncs to the cloud automatically. A backup is an extra copy saved to this device.':'Your data is stored on this device. A backup is a copy saved as a file you can keep.'}</div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'14px'}}>
              <div>
                <button onClick={handleExport} className={pulseBackupBtn?'backup-pulse':''} style={{width:'100%',padding:'10px',background:BRASS,border:'none',borderRadius:'11px',color:'#fff',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}><Ico n="dl" s={13} c="#fff"/> Backup</button>
                <div style={{fontSize:'10.5px',color:'var(--quiet)',textAlign:'center',marginTop:'4px'}}>Save a copy as a file</div>
              </div>
              <div>
                <button onClick={()=>setRestoreConfirmOpen(true)} style={{width:'100%',padding:'10px',background:'var(--surface)',border:'1.5px solid var(--border)',borderRadius:'11px',color:'var(--ink)',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}><Ico n="ul" s={13} c="var(--muted)"/> Restore</button>
                <div style={{fontSize:'10.5px',color:'var(--quiet)',textAlign:'center',marginTop:'4px'}}>Load a saved copy</div>
              </div>
              <input type="file" ref={fileRef} style={{display:'none'}} accept=".json" onChange={handleImport}/>
            </div>

            <div style={{borderTop:'1px solid var(--border-2)',paddingTop:'12px'}}>
              {!wipeMounted
                ?<>
                  <div style={{fontSize:'12.5px',fontWeight:800,color:'var(--ink)'}}>Start again</div>
                  <div style={{fontSize:'11.5px',color:'var(--muted)',lineHeight:1.45,margin:'2px 0 9px'}}>{session?'Removes every shift, all TOIL, and your rank and pay point, from this device and the cloud.':'Removes every shift, all TOIL, and your rank and pay point from this device.'} You'll be asked to confirm.</div>
                  <button onClick={()=>setWipeConf(true)} style={{width:'100%',padding:'10px',background:'transparent',border:'1.5px solid var(--surface-red-mid)',borderRadius:'11px',color:'var(--text-red-deep)',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}><Ico n="trash" s={13} c="var(--text-red-deep)"/> Wipe all data</button>
                </>
                :<div className={'alert-pop'+(wipeConf?'':' pop-out')} style={{background:'var(--tint-red)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'12px'}}>
                    <div style={{textAlign:'center',color:'var(--text-red-deep)',fontWeight:700,fontSize:'12px',marginBottom:'9px',lineHeight:1.4}}>Are you absolutely sure?<br/><span style={{fontSize:'11px',fontWeight:600,color:'var(--text-red-deep)'}}>{session ? 'Deletes every shift, all TOIL, and your rank and pay point, on this device and in the cloud. ' : 'Deletes every shift, all TOIL, and your rank and pay point on this device. '}This cannot be undone unless you have downloaded a backup file to your device.</span></div>
                    <div style={{display:'flex',gap:'6px'}}>
                      <button onClick={()=>setWipeConf(false)} disabled={wipingData} style={{flex:1,padding:'9px',background:'transparent',border:'1px solid var(--border)',borderRadius:'9px',color:'var(--muted)',fontWeight:700,fontSize:'12.5px',fontFamily:'inherit',cursor:'pointer'}}>Cancel</button>
                      <button onClick={handleWipe} disabled={wipingData} style={{flex:1,padding:'9px',background:'#dc2626',border:'none',borderRadius:'9px',color:'#fff',fontWeight:800,fontSize:'12.5px',fontFamily:'inherit',cursor:wipingData?'not-allowed':'pointer',opacity:wipingData?0.45:1}}>{wipingData?'Wiping…':'Yes, wipe everything'}</button>
                    </div>
                  </div>
              }
            </div>

            {session&&(
              <div style={{borderTop:'1px solid var(--border-2)',marginTop:'11px',paddingTop:'11px'}}>
                {!deleteAcctMounted ? (
                  <button onClick={()=>setDeleteAcctConf(true)} style={{width:'100%',padding:'10px',background:'transparent',border:'1.5px solid var(--surface-red-mid)',borderRadius:'11px',color:'var(--text-red-deep)',fontWeight:800,fontSize:'13px',fontFamily:'inherit',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}><Ico n="trash" s={13} c="var(--text-red-deep)"/> Delete account</button>
                ) : (
                  <div className={'alert-pop'+(deleteAcctConf?'':' pop-out')} style={{background:'var(--tint-red)',border:'1px solid var(--border-2)',borderRadius:'13px',padding:'12px'}}>
                    <div style={{fontSize:'11.5px',color:'var(--text-red-deep)',lineHeight:1.5,fontWeight:700,marginBottom:'10px'}}>This permanently deletes your account and email registration, and all data stored in the cloud under it. Data already on this device isn't touched. Your email becomes available for a brand new account afterwards. This can't be undone.</div>
                    <div style={{fontSize:'10px',color:'var(--text-red-deep)',fontWeight:900,marginBottom:'6px',textTransform:'uppercase',letterSpacing:'0.06em'}}>Type your email to confirm: {session.user?.email}</div>
                    <input
                      value={deleteAcctTyped}
                      onChange={e=>setDeleteAcctTyped(e.target.value)}
                      placeholder={session.user?.email}
                      style={{width:'100%',background:'var(--surface)',border:'1px solid var(--border)',padding:'11px 12px',borderRadius:'12px',fontWeight:700,fontSize:'16px',fontFamily:'inherit',boxSizing:'border-box',color:'var(--ink)',marginBottom:'10px'}}
                    />
                    <div style={{display:'flex',gap:'6px'}}>
                      <button onClick={()=>{ setDeleteAcctConf(false); setDeleteAcctTyped(''); }} style={{flex:1,padding:'9px',background:'transparent',border:'1px solid var(--border)',borderRadius:'9px',color:'var(--muted)',fontWeight:700,fontSize:'12.5px',fontFamily:'inherit',cursor:'pointer'}}>Cancel</button>
                      <button
                        onClick={handleDeleteAccount}
                        disabled={deleteAcctTyped !== session.user?.email || deletingAcct}
                        style={{flex:1,padding:'9px',background:'#dc2626',opacity:(deleteAcctTyped===session.user?.email && !deletingAcct)?1:0.45,border:'none',borderRadius:'9px',color:'#fff',fontWeight:900,fontSize:'10px',fontFamily:'inherit',cursor:(deleteAcctTyped===session.user?.email)?'pointer':'not-allowed',textTransform:'uppercase',letterSpacing:'0.06em'}}
                      >{deletingAcct?'Deleting…':'Delete Permanently'}</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
        if (dataModalOpen) dataModalContentRef.current = <>{cardHeader}<div style={{marginTop:'13px'}}>{cardBody}</div></>;
        return (
          <>
            <div style={acctBase}>
              {cardBody ? <div className="accordion-in">{cardBody}</div> : null}
            </div>
            {dataModalMounted && contentWrapRef.current && createPortal(
              <div ref={dataModalTrapRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Account & data" className={'modal-pop'+(dataModalOpen?'':' pop-out')} style={modalBoxStyle(acctBase)}>{dataModalContentRef.current}</div>,
              contentWrapRef.current
            )}
          </>
        );
      })()}


      </div>)}
      </div>
      {!split&&!page&&<VersionLine/>}
      {privacyNoticeOpen && <PrivacyNotice brass={BRASS} onClose={()=>setPrivacyNoticeOpen(false)}/>}

      {/* ── Backdrop for the desktop popup cards above — click
           anywhere outside the open card to close it. Only one card
           can be open in modal form at a time (each card's onClick
           closes the other four first), so closing all five here is
           equivalent to closing whichever one is actually open.
           Portalled to contentWrapRef, same reasoning as the popup
           cards themselves (see modalBoxStyle above). ── */}
      {anyModalMounted && contentWrapRef.current && createPortal(
        <div onClick={()=>{ setConfigExpanded(false); setTaxImpactExpanded(false); setFinancialYearsExpanded(false); setExportDataExpanded(false); setDataManagementExpanded(false); setImportExpanded(false); setDedExpanded(false); }} className={anyModalOpen?'ov-in':'ov-out'} style={{position:'fixed',inset:0,background:'rgba(15,23,42,0.4)',backdropFilter:'blur(6px)',WebkitBackdropFilter:'blur(6px)',zIndex:55}}/>,
        contentWrapRef.current
      )}
    </div>
  );
}
