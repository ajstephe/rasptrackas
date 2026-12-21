import { useEffect, useRef, useState } from 'react';
import { buildCalendarWeeks, localDateStr } from '../lib/payPeriods.js';
import { KEYS, dualWrite } from '../lib/storage.js';
import { fmt, fmtHrs, fmtGBP, fmtD, payLabel } from '../lib/format.js';
import { isOtSubmitted, isPaSubmitted, effectiveOtDate, paPayDate, paWindowFor, paPayMonthFor, paPayPeriodFor, periodIdxForDate } from '../lib/calc.js';
import { RATE_TIER_LABEL } from '../lib/payRates.js';
import { Ico } from './Icons.jsx';
import { SegSlider } from './SegSlider.jsx';
import { submitWindow } from '../lib/deadline.js';

// ─── Summary tab (List View + Calendar View) ────────────────────────────────
// Extracted verbatim from App.jsx's tab==='months' block — no behaviour
// change. The biggest and most state-entangled of the six tabs (dual view
// modes, heavy per-period/per-day derived figures, swipe handling), so it
// takes the most props of any extraction so far - all explicit, nothing
// bundled into an opaque object.
export function TabSummary({
  isWide, S, MONO, BRASS,
  stickyRef, mainRef, monthRefs, entryRefs, calSwipeStartX,
  breakdownView, setBreakdownView, defaultBreakdownView, setDefaultBreakdownView,
  currPeriodIdx, calPeriodIdx, setCalPeriodIdx, expanded, setExpanded,
  calLegendExpanded, setCalLegendExpanded,
  focusEntryId, confirmDel, setConfirmDel, setPulsePeriodIdx, setCarmsFilter,
  setSelectedCalDay, setConfirmCreateDay,
  PAY_PERIODS, fyEntries, totals, carmsOutstanding, todayStr, entryNet,
  calcEntry, crossPeriodInfo, renderDatePills, renderFYTotalsCard,
  openQuickSubmit, jumpTo, snapToActiveMonth, startEdit, delEntry, setTab, animClass='fi',
}) {
  // Hours split by claim status: overtime marked submitted on CARMS, and
  // overtime still to submit (a future shift counts as planned instead).
  const hrsSplit = list => { let sub=0, pend=0, plan=0, nSub=0, nPend=0, nPlan=0; list.forEach(e=>{ const c=calcEntry(e); const h=c.h1+c.h2+c.h3; if(!h) return; if(e.date>todayStr) { plan+=h; nPlan++; } else if(isOtSubmitted(e)) { sub+=h; nSub++; } else { pend+=h; nPend++; } }); return {sub,pend,plan,nSub,nPend,nPlan}; };
  const RED='#dc2626', GRN='#059669';
  // Shifts worked in the previous pay year but claimed into one of this
  // year's pay months: their money counts in that month, so they're listed
  // there too (after the month's own shifts), carrying their "counted in"
  // mark. Hours worked still belong to the month they were worked.
  const lateInto = p => fyEntries.filter(e=>{
    if (e.date >= PAY_PERIODS[0].start) return false;
    const c = calcEntry(e);
    const inP = d => d>=p.start && d<=p.end;
    return (c.h1+c.h2+c.h3>0 && isOtSubmitted(e) && inP(effectiveOtDate(e))) || (c.pa>0 && isPaSubmitted(e) && inP(paPayDate(e)));
  });

  // Purely a gesture-visual concern (not app state), so it's local rather
  // than lifted like calSwipeStartX — mutated directly via the ref during
  // the drag rather than through React state, so the calendar visibly
  // tracks the finger at 60fps instead of only reacting once the swipe ends.
  const weeksGridRef = useRef(null);
  // Axis-lock for the calendar swipe — a touch that starts over the
  // calendar could just as easily be a vertical scroll as a horizontal
  // month-swipe, and letting both happen at once (the grid dragging
  // sideways while the page also scrolls under your thumb) feels like the
  // gesture is fighting itself. calSwipeAxisRef decides 'x' or 'y' from the
  // first few pixels of movement and commits to it for the rest of that
  // touch; only once it's decided 'x' do we call preventDefault to stop
  // the page's own vertical scroll for the remainder of the gesture.
  const calCardRef = useRef(null);
  // A computer-sized screen that's still narrow (a small laptop, a tablet
  // or foldable on its side): side by side, the calendar's days get too
  // small, so it takes the full width with the shifts below it.
  const [tight, setTight] = useState(()=>typeof window!=='undefined' && window.innerWidth<1200);
  useEffect(()=>{ const f=()=>setTight(window.innerWidth<1200); window.addEventListener('resize',f); return ()=>window.removeEventListener('resize',f); },[]);
  const calSwipeStartYRef = useRef(null);
  const calSwipeAxisRef = useRef(null);

  // React's onTouchMove is bound passively (matching the browser's own
  // default, for scroll performance), so calling preventDefault from the
  // JSX prop would silently do nothing — this needs a real, non-passive
  // listener attached directly to the node.
  useEffect(() => {
    const el = calCardRef.current;
    if (!el || isWide) return;
    const onMove = (e) => {
      if (calSwipeStartX.current===null || !weeksGridRef.current) return;
      const dx = e.touches[0].clientX - calSwipeStartX.current;
      const dy = e.touches[0].clientY - calSwipeStartYRef.current;
      if (calSwipeAxisRef.current===null) {
        // a couple of pixels of "is this even a drag yet" dead zone before
        // committing, so a near-vertical scroll never gets mistaken for x
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        calSwipeAxisRef.current = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      }
      if (calSwipeAxisRef.current!=='x') return; // vertical — let the page scroll as normal
      e.preventDefault();
      // rubber-banded past 90px so a long drag doesn't just keep dragging
      // the grid off into space — same idea as an iOS scroll-past-the-end
      // bounce, capped rather than elastic.
      const damped = Math.abs(dx) > 90 ? Math.sign(dx) * (90 + (Math.abs(dx) - 90) * 0.25) : dx;
      weeksGridRef.current.style.transform = `translateX(${damped}px)`;
    };
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => el.removeEventListener('touchmove', onMove);
  }, [isWide, calSwipeStartX, breakdownView]);
  // One breakdown layout for a pay period — overtime by rate (with the dates
  // each came from), Protection Allowance, TOIL, and anything still to submit —
  // shared by the Calendar's totals card and an opened month in Months view,
  // so the two always read the same way.
  const periodBreakdownRows = ({pb, tierHours, tierGross, tierDates, paCount, paGross, paDates, toilWorked, toilBanked, toilWaiting=0, carmsGroup, periodIdx, extra=null}) => {
    const lineRow = {display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:'10px',fontSize:'12.5px',fontWeight:700};
    const tier = (key,lbl) => tierHours[key]>0 && (
      <div key={key} style={{padding:'7px 0'}}>
        <div style={{...lineRow,color:'var(--ink)'}}><span>{fmtHrs(tierHours[key])} at {lbl}</span><span style={{fontFamily:MONO}}>{fmt(tierGross[key])}</span></div>
        <div style={{fontSize:'10px',fontWeight:700,color:'var(--quiet)',marginTop:'2px'}}>{renderDatePills(tierDates[key])}</div>
      </div>
    );
    const paLine = k => paCount[k]>0 && (
      <div key={k} style={{padding:'7px 0'}}>
        <div style={{...lineRow,color:'var(--text-amber-deep)'}}><span>{k} × {paCount[k]}</span><span style={{fontFamily:MONO}}>{fmt(paGross[k])}</span></div>
        <div style={{fontSize:'10px',fontWeight:700,color:'#b45309',marginTop:'2px'}}>{renderDatePills(paDates[k])}</div>
      </div>
    );
    const section = {borderTop:'1px solid var(--border-2)',padding:'8px 0 2px'};
    // Overtime and PA reach a payday from different windows: overtime
    // submitted inside the pay period, PA in the calendar month before.
    const wp = PAY_PERIODS[periodIdx], dShort = d => new Date(d+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'}).replace(/\bSep\b/,'Sept');
    const pw = wp ? paWindowFor(wp.month) : null;
    const win = wp ? { ot:`${dShort(wp.start)} – ${dShort(wp.end)}`, pa:`${dShort(pw.start).split(' ')[0]} – ${dShort(pw.end)}` } : null;
    // Phones stack the gross · net figures under the heading: beside
    // "Protection Allowance" there wasn't room and "net" wrapped alone.
    const secHead = (lbl,col,gross,net) => (
      <div style={isWide?{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:'8px'}:{display:'flex',flexDirection:'column',gap:'2px'}}>
        <span style={{fontSize:'10px',fontWeight:900,color:col,textTransform:'uppercase',letterSpacing:'0.06em'}}>{lbl}</span>
        <span style={{fontFamily:MONO,fontSize:'11px',fontWeight:600,color:'var(--quiet)'}}>{fmt(gross)} gross · <span style={{color:'#059669'}}>{fmt(net)} net</span></span>
      </div>
    );
    const linkRow = (onClick, icon, iconCol, label, value, valueCol, subLine) => (
      <button onClick={onClick} className="tap-row" style={{display:'flex',alignItems:'center',gap:'10px',width:'100%',background:'none',border:'none',borderTop:'1px solid var(--border-2)',padding:'11px 0 4px',textAlign:'left',fontFamily:'inherit',cursor:'pointer'}}>
        <Ico n={icon} s={14} c={iconCol}/>
        <span style={{flex:1,fontSize:'12.5px',fontWeight:700,color:'var(--ink)'}}>{label}{subLine&&<span style={{display:'block',fontSize:'11px',fontWeight:600,color:'var(--muted)',marginTop:'2px'}}>{subLine}</span>}</span>
        {value&&<span style={{fontFamily:MONO,fontSize:'13px',fontWeight:700,color:valueCol}}>{value}</span>}
        <Ico n="cR" s={13} c="var(--quiet)" w={2.2}/>
      </button>
    );
    // Expired TOIL paid as overtime this month isn't from any shift here.
    const toilPaid = (pb.parts||[]).filter(x=>x.entry?.toilExpiry).reduce((a,x)=>a+x.amount,0);
    const noOT = tierHours.t133+tierHours.t150+tierHours.t200===0 && !(pb.imported>0) && toilPaid<0.005;
    const noPA = paCount.PA1+paCount.PA2+paCount.PA3===0;
    // An empty current pay month with claims still to submit from earlier
    // shifts (e.g. the start of a new pay year) points to them, as Months does.
    if (noOT && noPA && !extra && !toilWorked && !carmsGroup && periodIdx===currPeriodIdx && carmsOutstanding.totalClaims>0) { const n=carmsOutstanding.totalClaims; return (
      <div style={{padding:'18px 0 8px',textAlign:'center'}}>
        <div style={{fontSize:'13px',fontWeight:800,color:'var(--ink)'}}>No overtime or PA in this pay month yet</div>
        <div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',margin:'4px auto 12px',maxWidth:'36ch'}}>You still have <span style={{fontWeight:800,color:'var(--text-red-deep)'}}>{n} claim{n!==1?'s':''}</span> from earlier shifts to submit ({fmtGBP(carmsOutstanding.totalAmount)}). Once submitted, {n!==1?'they show':'it shows'} here in the pay month {n!==1?'they are':'it is'} paid in.</div>
        <button type="button" onClick={()=>setTab('carms')} style={{display:'inline-flex',alignItems:'center',gap:'6px',background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'9px 16px',fontSize:'13px',fontWeight:800,cursor:'pointer',fontFamily:'inherit'}}>Go to Awaits Submission</button>
      </div>
    ); }
    if (noOT && noPA && !extra && !toilWorked && !carmsGroup) return (
      <div style={{padding:'18px 0 8px',textAlign:'center'}}><div style={{fontSize:'13px',fontWeight:800,color:'var(--ink)'}}>No overtime or PA yet</div><div style={{fontSize:'11.5px',fontWeight:600,color:'var(--quiet)',marginTop:'3px'}}>Pick a day on the calendar to log a shift.</div></div>
    );
    return (<>
      {!noOT&&<div style={section}>
        {secHead(win?`Overtime · submitted ${win.ot}`:'Overtime','var(--text-blue-deep)',pb.ot,pb.otResult.net)}
        {tier('t133','1.33×')}{tier('t150','1.5×')}{tier('t200','2×')}
        {pb.imported>0&&<div style={{padding:'7px 0'}}>
          <div style={{...lineRow,color:'var(--ink)'}}><span>Already paid (entered in More)</span><span style={{fontFamily:MONO}}>{fmt(pb.imported)}</span></div>
          <div style={{fontSize:'10px',fontWeight:700,color:'var(--quiet)',marginTop:'2px'}}>Your share of the overtime figure you entered, spread across these paydays</div>
        </div>}
        {toilPaid>0.005&&<div style={{padding:'7px 0'}}>
          <div style={{...lineRow,color:'var(--ink)'}}><span>TOIL expired, paid as overtime</span><span style={{fontFamily:MONO}}>{fmt(toilPaid)}</span></div>
          <div style={{fontSize:'10px',fontWeight:700,color:'var(--quiet)',marginTop:'2px'}}>Unused TOIL from an earlier month (see TOIL)</div>
        </div>}
      </div>}
      {!noPA&&<div style={section}>
        {secHead(win?`PA · submitted ${win.pa}`:'Protection Allowance','var(--text-amber-deep)',pb.pa,pb.paResult.net)}
        {paLine('PA1')}{paLine('PA2')}{paLine('PA3')}
      </div>}
      {/* e.g. the Calendar's planned-shifts section */}
      {extra}
      {(toilWorked>0||toilBanked>0)&&linkRow(()=>setTab('graph'),'clock','#7c3aed',<>TOIL <span style={{fontFamily:MONO,fontWeight:600,color:'var(--text-purple-deep)',marginLeft:'4px'}}>{fmtHrs(toilWorked)} worked → {fmtHrs(toilBanked)}{toilWaiting>0?'':' banked'}</span></>,null,null,
        // Unsubmitted TOIL isn't in the balance yet (TOIL page) — say how
        // much of this period's figure that is, so the two pages agree.
        toilWaiting>0 ? `${toilBanked-toilWaiting>1e-6?`${fmtHrs(toilBanked-toilWaiting)} in your balance · `:''}${fmtHrs(toilWaiting)} waiting to submit` : null)}
      {carmsGroup&&linkRow(ev=>{ ev.stopPropagation(); setTab('carms'); setPulsePeriodIdx(periodIdx); },'checklist',BRASS,'Overtime & PA to submit',fmtGBP(carmsGroup.periodTotal),'var(--text-red-deep)')}
    </>);
  };

  // Everything the Months view shows for one pay month: its shifts (by the
  // dates worked), its money (by claim date, from periodBreakdown), the
  // overtime/PA/TOIL breakdown for an opened month, and its hours split.
  const periodCalc = (p, idx) => {
    const pE=fyEntries.filter(e=>e.date>=p.start&&e.date<=p.end);
    const pb=totals.periodBreakdown[idx];
    // Hours-worked stats (top-of-card "Total O/T Hours", TOIL
    // worked/banked) stay period-local — what actually happened
    // in this period, regardless of submission status, matching
    // what the calendar cells for these dates show.
    let totalToilWorked=0,totalToilBanked=0,totalToilWaiting=0;
    pE.forEach(e=>{
      const c=calcEntry(e);
      totalToilWorked+=c.toilH; totalToilBanked+=c.toilBanked;
      if(!isOtSubmitted(e)&&e.date<=todayStr) totalToilWaiting+=c.toilBanked;
    });
    // OT Pay / PA box data is different on purpose: it iterates
    // EVERY entry in the financial year, not just ones worked in
    // this period, and groups each by which period its money is
    // actually submitted to — same attribution periodBreakdown
    // itself already uses. A shift worked 15 Jul but submitted
    // 16 Aug shows up here, in August's box, carrying its
    // original worked date (15/07) rather than the submission
    // date, so the box always matches what's genuinely in its
    // own Gross figure above it.
    let pa1=0,pa2=0,pa3=0;
    const tierHours = { t133:0, t150:0, t200:0 };
    const tierDates = { t133:[], t150:[], t200:[] };
    const tierGross = { t133:0, t150:0, t200:0 };
    const paDates = { PA1:[], PA2:[], PA3:[] };
    const paGross = { PA1:0, PA2:0, PA3:0 };
    fyEntries.forEach(e=>{
      const c=calcEntry(e);
      const otCounted = isOtSubmitted(e) && periodIdxForDate(effectiveOtDate(e))===idx;
      const paCounted = isPaSubmitted(e) && periodIdxForDate(paPayDate(e))===idx;
      const isCross = periodIdxForDate(e.date)!==idx;
      if (otCounted) {
        if (c.payH1>0) { tierHours.t133+=c.payH1; tierDates.t133.push({d:fmtD(e.date),counted:true,cross:isCross}); tierGross.t133+=c.ot1; }
        if (c.payH2>0) { tierHours.t150+=c.payH2; tierDates.t150.push({d:fmtD(e.date),counted:true,cross:isCross}); tierGross.t150+=c.ot2; }
        if (c.payH3>0) { tierHours.t200+=c.payH3; tierDates.t200.push({d:fmtD(e.date),counted:true,cross:isCross}); tierGross.t200+=c.ot3; }
      }
      if (paCounted) {
        if(e.paRate==='PA1'){pa1++; paDates.PA1.push({d:fmtD(e.date),counted:true,cross:false}); paGross.PA1+=c.pa;}
        else if(e.paRate==='PA2'){pa2++; paDates.PA2.push({d:fmtD(e.date),counted:true,cross:false}); paGross.PA2+=c.pa;}
        else if(e.paRate==='PA3'){pa3++; paDates.PA3.push({d:fmtD(e.date),counted:true,cross:false}); paGross.PA3+=c.pa;}
      }
    });
    const totG=pb.combinedGross, totN=pb.combinedNet;
    return { p, idx, pE, pb, totG, totN, tierHours, tierGross, tierDates, paGross, paDates, paCount:{PA1:pa1,PA2:pa2,PA3:pa3},
      totalToilWorked, totalToilBanked, totalToilWaiting, sp:hrsSplit(pE), carms:carmsOutstanding.groups.find(g=>g.periodIdx===idx) };
  };

  // ── Months view ──────────────────────────────────────────────────────────
  // A headline card with the tax year so far (and this pay month's hours
  // split), then one line per pay month: a bar for its size, gross and net
  // in columns, and a status that only speaks up when there's something to
  // do. Planned shifts show in sky blue under the figures they'd add to.
  // Opening a month shows its breakdown beside a list of its shifts; opening
  // a shift shows its rates, notes, and Edit / Delete.
  const listRef = useRef(null);
  // Trial layout: Pay periods, Year and Old School. The old Shifts view
  // folds into Pay periods.
  useEffect(() => { if (breakdownView==='compact') setBreakdownView('calendar'); }, [breakdownView, setBreakdownView]);
  const [openShift, setOpenShift] = useState(null);
  // Past months with nothing in them fold into one line until asked for.
  const [showEmpty, setShowEmpty] = useState(false);
  const [hoverM, setHoverM] = useState(null);   // year chart column under the mouse: its month's idx
  const [listW, setListW] = useState(null);
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver==='undefined') return;
    const ro = new ResizeObserver(([en]) => setListW(en.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [breakdownView]);
  // Old School: its heading row sticks just under the view switcher, so
  // track how tall that sticky switcher is.
  const osHeadRef = useRef(null);
  const [stickyH, setStickyH] = useState(58);
  useEffect(() => {
    const el = stickyRef.current; if (!el || typeof ResizeObserver==='undefined') return;
    const ro = new ResizeObserver(() => setStickyH(el.offsetHeight));
    ro.observe(el); setStickyH(el.offsetHeight);
    return () => ro.disconnect();
  }, [stickyRef]);
  const W = listW ?? (isWide ? 1000 : 360);
  const rowCols = isWide && W>=760;              // month lines in columns
  const roomy = W>=1150;                         // wider name and figure columns
  const sideBySide = isWide && W>=1080;          // opened month: breakdown beside shifts
  const shiftCols = isWide && (sideBySide ? W-356 : W-32)>=720;  // shift list in columns
  const MONTH_COLS = roomy ? 'minmax(0,1fr) 112px 104px 176px 28px' : 'minmax(0,1fr) 100px 92px 160px 28px';
  const SHIFT_COLS = '64px minmax(0,1fr) 56px 92px 92px 150px 40px 28px';
  const label = {fontSize:'10px',fontWeight:900,letterSpacing:'0.07em',textTransform:'uppercase',color:'var(--quiet)'};

  // The arrow sits in its own 28px box: the outline icon alone let a click
  // between its strokes fall through without opening anything.
  const chevron = open => <span aria-hidden="true" style={{display:'inline-flex',alignItems:'center',justifyContent:'center',width:'28px',height:'28px',flexShrink:0}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--quiet)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{pointerEvents:'none',transition:'transform 0.25s',transform:open?'rotate(180deg)':'none',flexShrink:0}}><polyline points="6 9 12 15 18 9"/></svg></span>;
  const tick = <span title="All submitted" aria-label="All submitted" style={{display:'inline-flex',alignItems:'center',justifyContent:'center',width:'20px',height:'20px',borderRadius:'50%',background:'var(--tint-green)',flexShrink:0}}><Ico n="check" s={11} c="var(--text-green-deep)" w={3.2}/></span>;
  const nowTag = <span style={{fontSize:'9px',fontWeight:900,letterSpacing:'0.06em',textTransform:'uppercase',color:'#fff',background:BRASS,borderRadius:'999px',padding:'1px 6px',flexShrink:0}}>Now</span>;
  const tag = (txt,bg,col) => <span key={txt} style={{fontSize:'10.5px',fontWeight:800,padding:'1px 7px',borderRadius:'6px',background:bg,color:col,whiteSpace:'nowrap'}}>{txt}</span>;
  const money = (v,col,size=14.5,w=600) => <span style={{fontFamily:MONO,fontSize:`${size}px`,fontWeight:w,color:col,whiteSpace:'nowrap'}}>{v}</span>;
  const dash = <span style={{fontFamily:MONO,fontSize:'14px',color:'var(--quiet)'}}>—</span>;
  const lineItem = (l,r,col='var(--ink)') => <div style={{display:'flex',justifyContent:'space-between',gap:'10px',fontSize:'12.5px',fontWeight:600,color:'var(--muted)',padding:'3px 0'}}><span>{l}</span><span style={{fontFamily:MONO,fontWeight:600,color:col,whiteSpace:'nowrap'}}>{r}</span></div>;
  const goSubmit = (ev, idx) => { ev.stopPropagation(); setTab('carms'); setPulsePeriodIdx(idx); };
  const submitLink = (m, size=12) => (
    <button type="button" onClick={ev=>goSubmit(ev,m.idx)} style={{display:'inline-flex',alignItems:'center',gap:'5px',background:'var(--tint-red)',color:'var(--text-red-deep)',border:'none',borderRadius:'999px',padding:'3px 10px',fontSize:`${size}px`,fontWeight:800,cursor:'pointer',fontFamily:'inherit',whiteSpace:'nowrap'}}>
      {fmtGBP(m.carms.periodTotal)} to submit <Ico n="cR" s={10} c="var(--text-red-deep)" w={2.6}/>
    </button>
  );
  // Opening or closing a month also clears the bar's hover box, so it
  // doesn't sit over the month that's just opened.
  const toggleMonth = m => { setExpanded(expanded===m.p.month?null:m.p.month); };
  // A month line contains the to-submit button, so it's a role="button"
  // div rather than a <button> (which may not hold another button).
  const pressable = fn => ({role:'button', tabIndex:0, onClick:fn, onKeyDown:e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); fn(); } }});
  // Planned shifts get their own sky-blue line, so they're only named here
  // when a month has nothing else in it.
  const shiftsTxt = m => { const n=m.sp.nSub+m.sp.nPend; return n===0&&m.sp.nPlan>0 ? `${m.sp.nPlan} planned shift${m.sp.nPlan!==1?'s':''}` : `${n} shift${n!==1?'s':''}`; };
  // Nothing worked or paid yet (planned shifts don't count).
  const isEmpty = m => m.totG===0 && m.totN===0 && !m.carms && m.pE.every(e=>e.date>todayStr) && lateInto(m.p).length===0;
  const monthStatus = m => m.carms ? submitLink(m, 11.5)
    : !isEmpty(m) ? tick
    : m.pE.length>0 ? <span style={{fontSize:'12px',fontWeight:700,color:'var(--exp-ink)'}}>Planned</span> : null;

  // ── An opened month ──
  const tierLines = m => [['t133','1.33×'],['t150','1.5×'],['t200','2×']].filter(([k])=>m.tierHours[k]>0).map(([k,l])=>({lbl:l,h:m.tierHours[k],g:m.tierGross[k]}));
  const paLines = m => ['PA1','PA2','PA3'].filter(k=>m.paCount[k]>0).map(k=>({lbl:k,n:m.paCount[k],g:m.paGross[k]}));

  // What the month's pay is made of, in a small box beside (or above) its
  // shifts: overtime by rate, PA, then TOIL. The month's total is already on
  // its line, so it isn't repeated here.
  const monthMakeUp = m => {
    const ot=m.pb.ot, pa=m.pb.pa;
    const sec = (txt,v,col) => <div style={{display:'flex',justifyContent:'space-between',gap:'10px',fontSize:'12.5px',fontWeight:800,color:col,marginTop:'7px'}}><span>{txt}</span><span style={{fontFamily:MONO}}>{fmt(v)}</span></div>;
    return (
      <div style={{background:'var(--surface-2)',border:'1px solid var(--border-2)',borderRadius:'11px',padding:'9px 12px'}}>
        <div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)'}}>Shifts worked {fmtD(m.p.start)} – {fmtD(m.p.end)}</div>
        {ot>0.005&&<>{sec('Overtime',ot,'var(--text-blue-deep)')}{tierLines(m).map(r=><div key={r.lbl}>{lineItem(`${fmtHrs(r.h)} at ${r.lbl}`,fmt(r.g),'var(--muted)')}</div>)}{(()=>{ const t=(m.pb.parts||[]).filter(x=>x.entry?.toilExpiry).reduce((a,x)=>a+x.amount,0); return t>0.005&&lineItem('TOIL expired, paid as overtime',fmt(t),'var(--muted)'); })()}</>}
        {pa>0.005&&<>{sec('Protection Allowance',pa,'var(--text-amber-deep)')}{paLines(m).map(r=><div key={r.lbl}>{lineItem(`${r.lbl} × ${r.n}`,fmt(r.g),'var(--muted)')}</div>)}</>}
        {ot<=0.005&&pa<=0.005&&<div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',marginTop:'5px'}}>Nothing submitted into this pay month yet.</div>}
        {(m.totalToilWorked>0||m.totalToilBanked>0)&&<button type="button" onClick={ev=>{ev.stopPropagation(); setTab('graph');}} className="tap-row" style={{display:'flex',alignItems:'center',gap:'8px',width:'100%',marginTop:'9px',padding:'8px 0 1px',borderTop:'1px solid var(--border-2)',borderLeft:'none',borderRight:'none',borderBottom:'none',background:'none',fontFamily:'inherit',cursor:'pointer',textAlign:'left'}}>
          <Ico n="clock" s={14} c="#7c3aed"/>
          <span style={{flex:1,fontSize:'12.5px',fontWeight:700,color:'var(--ink)'}}>TOIL <span style={{color:'var(--text-purple-deep)',fontFamily:MONO,fontWeight:600}}>{fmtHrs(m.totalToilWorked)} → {fmtHrs(m.totalToilBanked)}{m.totalToilWaiting>0?'':' banked'}</span>
            {/* Unsubmitted TOIL isn't in the balance yet (TOIL page) — say how much of this is, so the two pages agree. */}
            {m.totalToilWaiting>0&&<span style={{display:'block',fontSize:'11px',fontWeight:600,color:'var(--muted)',marginTop:'2px'}}>{m.totalToilBanked-m.totalToilWaiting>1e-6?`${fmtHrs(m.totalToilBanked-m.totalToilWaiting)} in your balance · `:''}{fmtHrs(m.totalToilWaiting)} waiting to submit</span>}
          </span>
          <Ico n="cR" s={13} c="var(--quiet)" w={2.2}/>
        </button>}
      </div>);
  };

  // One shift as a line, shared by the Shifts view and an opened month:
  // the date, the reason with its hours, tags and one status, then gross
  // and net, a delete icon and a chevron. A red status is the button that
  // marks that claim submitted. Opening the line shows its rates, PA,
  // note, and Submit / Edit / Delete.
  const shiftLine = (e, m, card=false) => {
    const c=calcEntry(e), open=openShift===e.id, fut=e.date>todayStr;
    const hrs=c.h1+c.h2+c.h3, hasPA=e.paRate&&e.paRate!=='None', hasClaim=hrs>0||hasPA;
    const otTodo=!fut&&hrs>0&&!isOtSubmitted(e), paTodo=!fut&&hasPA&&!isPaSubmitted(e);
    const net=c.gross>0.005?entryNet(e):0;
    const toilOnly=c.gross<0.005&&c.toilBanked>0;
    const late=e.date<m.p.start||e.date>m.p.end, xp=crossPeriodInfo(e);
    const focus=focusEntryId===e.id, deleting=confirmDel===e.id;
    const dt=new Date(e.date+'T12:00:00');
    const quick = (ev,parts) => { ev.stopPropagation(); openQuickSubmit(e,parts); };
    const todo = (txt,parts) => <button key={txt} type="button" title="Pick the date you submitted it" onClick={ev=>quick(ev,parts)} style={{background:'var(--tint-red)',color:'var(--text-red-deep)',border:'none',borderRadius:'999px',padding:'1px 9px',fontSize:'11.5px',fontWeight:800,cursor:'pointer',fontFamily:'inherit',whiteSpace:'nowrap'}}>{txt}</button>;
    const status = fut ? <span style={{fontSize:'11.5px',fontWeight:800,color:'var(--exp-ink)'}}>Planned</span>
      : !hasClaim ? <span style={{fontSize:'11.5px',fontWeight:700,color:'var(--quiet)'}}>Record only</span>
      : (otTodo||paTodo) ? <>{otTodo&&todo('Submit overtime',{ot:true})}{paTodo&&todo(`Submit ${e.paRate}`,{pa:true})}</>
      : <span style={{display:'inline-flex',alignItems:'center',gap:'3px',fontSize:'11.5px',fontWeight:800,color:'var(--text-green-deep)',whiteSpace:'nowrap'}}><Ico n="check" s={11} c="var(--text-green-deep)" w={3.2}/>Submitted</span>;
    // Which payday each part is paid on: PA the month after it goes in,
    // overtime by its pay period. PA's tag names its payday; overtime only
    // gets one when it differs from PA's or from this shift's own period.
    const paPaid = hasPA&&isPaSubmitted(e) ? paPayPeriodFor(e.paSubmittedDate||e.date) : null;
    const otPaid = hrs>0&&c.ot>0&&isOtSubmitted(e) ? submitWindow(effectiveOtDate(e))?.period : null;
    const ownP = submitWindow(e.date)?.period;
    const otTag = otPaid && ((paPaid && otPaid.month!==paPaid.month) || otPaid.month!==ownP?.month);
    const tags = [
      e.takeAs==='toil'&&tag('TOIL','var(--tint-purple)','var(--tag-purple)'),
      e.takeAs==='mix'&&tag('Mix','var(--tint-purple)','var(--tag-purple)'),
      hasPA&&tag(paPaid?`${e.paRate} · paid ${paPaid.short}`:e.paRate,'var(--tint-amber)','var(--text-amber-deep)'),
      late&&tag('Late claim','var(--tint-indigo)','var(--text-indigo-deep)'),
      otTag&&tag(`Overtime · paid ${otPaid.short}`,'var(--tint-indigo)','var(--text-indigo-deep)'),
      xp&&!hasPA&&!otTag&&tag(`Paid in ${xp.label}`,'var(--tint-indigo)','var(--text-indigo-deep)'),
      e.comments&&tag('Note','var(--chip-bg)','var(--muted)'),
    ].filter(Boolean);
    const gCol = fut?'var(--exp-ink)':'var(--text-navy)', nCol = fut?'var(--exp)':GRN;
    const toggle = () => { setConfirmDel(null); setOpenShift(open?null:e.id); };
    const base = {...pressable(toggle), 'aria-expanded':open, className:`tap-row${focus?' entry-flash':''}`};
    const rowBg = focus ? 'var(--tint-blue)' : 'transparent';
    const btn = {borderRadius:'8px',padding:'6px 12px',fontSize:'12.5px',fontWeight:800,cursor:'pointer',fontFamily:'inherit'};
    // Its own roomy target, set apart from the figures and the chevron, so a
    // tap meant for it doesn't land on the line (or the other way round).
    const trash = <button type="button" aria-label="Delete this shift" title="Delete shift" onClick={ev=>{ ev.stopPropagation(); setConfirmDel(deleting?null:e.id); }} onKeyDown={ev=>ev.stopPropagation()} style={{display:'flex',alignItems:'center',justifyContent:'center',width:'40px',height:'40px',margin:'-6px 0',borderRadius:'10px',background:deleting?'var(--tint-red)':'transparent',border:'none',cursor:'pointer',padding:0,touchAction:'manipulation'}}><Ico n="trash" s={15} c="#ef4444"/></button>;
    const moneyCells = toilOnly
      ? <span style={{fontSize:'12.5px',fontWeight:700,color:'var(--text-purple-deep)',whiteSpace:'nowrap'}}>{fmtHrs(c.toilBanked)} TOIL</span>
      : null;
    const tierLbl = (h,x,r) => `${fmtHrs(h)} at ${x} · £${r.toFixed(2)}/hr`;
    const otState = fut ? '' : isOtSubmitted(e) ? ' · ✓ submitted' : ' · not submitted';
    const confirmStrip = deleting&&(
      <div className="accordion-in" style={{display:'flex',alignItems:'center',gap:'8px',background:'var(--tint-red)',borderRadius:'10px',padding:'8px 10px',margin:card?'8px 0 4px':'0 0 8px'}}>
        <span style={{flex:1,fontSize:'13px',fontWeight:800,color:'var(--text-red-deep)'}}>Delete this shift?</span>
        <button type="button" onClick={()=>setConfirmDel(null)} style={{...btn,background:'var(--surface)',border:'1px solid var(--border)',color:'var(--muted)'}}>Cancel</button>
        <button type="button" onClick={()=>{ setOpenShift(null); delEntry(e.id); }} style={{...btn,background:'#dc2626',border:'none',color:'#fff'}}>Delete</button>
      </div>
    );
    const details = open&&(
      <div className="accordion-in" style={{background:'var(--surface-2)',borderRadius:'10px',padding:'10px 12px',margin:card?'8px 0 4px':shiftCols?'0 0 8px 106px':'0 0 8px'}}>
        {c.payH1>0&&lineItem(tierLbl(c.payH1,'1.33×',c.r.r133)+otState,fmt(c.ot1))}
        {c.payH2>0&&lineItem(tierLbl(c.payH2,'1.5×',c.r.r150)+otState,fmt(c.ot2))}
        {c.payH3>0&&lineItem(tierLbl(c.payH3,'2×',c.r.r200)+otState,fmt(c.ot3))}
        {c.toilH>0&&lineItem(`${fmtHrs(c.toilH)} at ${RATE_TIER_LABEL[c.otRateTier]}× as TOIL${otState}`,`${fmtHrs(c.toilBanked)} banked`,'var(--text-purple-deep)')}
        {hasPA&&lineItem(`${e.paRate}${fut?'':isPaSubmitted(e)?` · ✓ submitted · paid ${paPaid?.month.split(' ')[0]||''}`:` · not submitted (in by ${fmtD(paWindowFor(paPayMonthFor(todayStr)).end).replace(/\s\d{4}$/,'')} for ${payLabel(paPayMonthFor(todayStr))})`}`,fmt(c.pa),'var(--text-amber-deep)')}
        {!hasClaim&&!toilOnly&&<div style={{fontSize:'12.5px',fontWeight:600,color:'var(--muted)'}}>A record of the shift, with nothing to submit.</div>}
        {otTag&&<div style={{fontSize:'12px',fontWeight:600,color:'var(--text-indigo-deep)',marginTop:'4px'}}>Overtime paid in {payLabel(otPaid.month)}</div>}
        {e.comments&&<div style={{fontSize:'12.5px',fontStyle:'italic',color:'var(--ink)',borderLeft:'2px solid var(--border)',paddingLeft:'8px',margin:'8px 0 2px',whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{e.comments}</div>}
        <div style={{display:'flex',gap:'8px',marginTop:'10px',flexWrap:'wrap',alignItems:'center'}}>
          {otTodo&&<button type="button" onClick={ev=>quick(ev,{ot:true})} style={{...btn,display:'inline-flex',alignItems:'center',gap:'6px',background:'var(--tint-red)',border:'1px solid color-mix(in srgb, #dc2626 40%, transparent)',color:'var(--text-red-deep)'}}><Ico n="cal" s={12} c="var(--text-red-deep)"/>Submit overtime</button>}
          {paTodo&&<button type="button" onClick={ev=>quick(ev,{pa:true})} style={{...btn,display:'inline-flex',alignItems:'center',gap:'6px',background:'var(--tint-red)',border:'1px solid color-mix(in srgb, #dc2626 40%, transparent)',color:'var(--text-red-deep)'}}><Ico n="cal" s={12} c="var(--text-red-deep)"/>Submit {e.paRate}</button>}
          <button type="button" onClick={()=>startEdit(e)} style={{...btn,display:'inline-flex',alignItems:'center',gap:'6px',background:'var(--surface)',border:'1px solid var(--border)',color:'var(--ink)'}}><Ico n="edit" s={12} c="var(--muted)"/>Edit</button>
          <button type="button" onClick={()=>setConfirmDel(e.id)} style={{...btn,display:'inline-flex',alignItems:'center',gap:'6px',background:'transparent',border:'none',color:'var(--text-red-deep)'}}><Ico n="trash" s={12} c="#ef4444"/>Delete</button>
        </div>
      </div>
    );
    // A shift as its own boxed card (the Shifts view): date box, reason and
    // tags, gross / net on the right; status chips, delete and the arrow
    // along the bottom. Opening it shows the same details inside the card.
    if (card) {
      const pill = (txt,bg,col,ok) => <span key={txt} style={{display:'inline-flex',alignItems:'center',gap:'3px',background:bg,color:col,borderRadius:'999px',padding:'2px 9px',fontSize:'11.5px',fontWeight:800,whiteSpace:'nowrap'}}>{ok&&<Ico n="check" s={11} c={col} w={3.2}/>}{txt}</span>;
      const otDone=hrs>0&&isOtSubmitted(e), paDone=hasPA&&isPaSubmitted(e);
      const chips = fut ? pill('Planned','var(--exp-tint)','var(--exp-ink)')
        : !hasClaim ? pill('Record only','var(--chip-bg)','var(--quiet)')
        : (otTodo||paTodo) ? <>{otDone&&pill('Overtime','var(--tint-green)','var(--text-green-deep)',true)}{paDone&&pill(e.paRate,'var(--tint-green)','var(--text-green-deep)',true)}{otTodo&&todo('Submit overtime',{ot:true})}{paTodo&&todo(`Submit ${e.paRate}`,{pa:true})}</>
        : pill('Submitted','var(--tint-green)','var(--text-green-deep)',true);
      return (
        <div key={e.id} ref={el=>entryRefs.current[e.id]=el} className={focus?'entry-flash':undefined} style={{background:focus?'var(--tint-blue)':fut?'var(--exp-tint)':(otTodo||paTodo)?'var(--tint-red)':hasClaim?'var(--tint-green)':'var(--surface)',border:fut?'1.5px dashed color-mix(in srgb, var(--exp) 45%, transparent)':(otTodo||paTodo)?'1px solid color-mix(in srgb, #dc2626 30%, transparent)':hasClaim?'1px solid color-mix(in srgb, #059669 30%, transparent)':'1px solid var(--border-2)',borderRadius:'14px',boxShadow:'0 1px 6px rgba(15,23,42,0.06)',padding:'12px 12px 6px 14px',minWidth:0,transition:'background 0.4s ease'}}>
          <div {...base} style={{display:'flex',gap:'12px',alignItems:'flex-start',cursor:'pointer'}}>
            <span style={{width:'46px',flexShrink:0,textAlign:'center',lineHeight:1,borderRadius:'10px',background:fut?'var(--exp-tint)':'var(--surface-2)',border:'1px solid var(--border-2)',padding:'7px 0 6px'}}>
              <span style={{display:'block',fontSize:'19px',fontWeight:900,color:fut?'var(--exp-ink)':'var(--ink)'}}>{dt.getDate()}</span>
              <span style={{fontSize:'9.5px',fontWeight:900,letterSpacing:'0.07em',textTransform:'uppercase',color:'var(--quiet)'}}>{dt.toLocaleDateString('en-GB',{month:'short'})}</span>
            </span>
            <span style={{flex:1,minWidth:0}}>
              <span style={{display:'block',fontSize:'14.5px',fontWeight:800,color:'var(--ink)',overflowWrap:'anywhere'}}>{e.reason||'Shift'}</span>
              <span style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'4px 6px',marginTop:'4px',fontSize:'12px',fontWeight:600,color:'var(--muted)'}}>{hrs>0&&<span>{fmtHrs(hrs)}</span>}{tags}</span>
            </span>
            <span style={{textAlign:'right',flexShrink:0}}>
              {moneyCells || (<><span style={{display:'block'}}>{money(fmt(c.gross),gCol,15,700)}</span><span style={{display:'block',marginTop:'2px'}}>{money(`${fmt(net)} net`,nCol,12.5)}</span></>)}
            </span>
          </div>
          <div style={{display:'flex',alignItems:'center',gap:'6px',marginTop:'10px',paddingTop:'6px',borderTop:'1px solid var(--border-2)',minHeight:'40px'}}>
            <span style={{flex:1,minWidth:0,display:'flex',flexWrap:'wrap',alignItems:'center',gap:'4px 6px'}}>{chips}</span>
            {trash}
            <button type="button" aria-label={open?'Hide details':'Show details'} aria-expanded={open} onClick={ev=>{ ev.stopPropagation(); toggle(); }} style={{display:'flex',alignItems:'center',justifyContent:'center',width:'36px',height:'34px',borderRadius:'9px',background:'var(--surface-2)',border:'none',cursor:'pointer',padding:0}}>{chevron(open)}</button>
          </div>
          {confirmStrip}
          {details}
        </div>
      );
    }
    return (
      <div key={e.id} ref={el=>entryRefs.current[e.id]=el}>
        {shiftCols ? (
          <div {...base} style={{display:'grid',gridTemplateColumns:SHIFT_COLS,gap:'10px',alignItems:'center',padding:'9px 4px',borderBottom:open||deleting?'none':'1px solid var(--border-2)',cursor:'pointer',background:rowBg,borderRadius:'8px',transition:'background 0.4s ease'}}>
            <span style={{fontWeight:800,fontSize:'13px',color:fut?'var(--exp-ink)':'var(--ink)',whiteSpace:'nowrap'}}>{dt.toLocaleDateString('en-GB',{day:'numeric',month:'short'})}</span>
            <span style={{minWidth:0,display:'flex',flexWrap:'wrap',alignItems:'center',gap:'4px 6px'}}><span style={{fontSize:'13px',fontWeight:600,color:'var(--ink)',overflowWrap:'anywhere'}}>{e.reason||'Shift'}</span>{tags}</span>
            <span style={{textAlign:'right'}}>{money(fmtHrs(hrs),'var(--ink)',13.5,500)}</span>
            {moneyCells ? <span style={{gridColumn:'span 2',textAlign:'right'}}>{moneyCells}</span> : (<>
              <span style={{textAlign:'right'}}>{money(fmt(c.gross),gCol,13.5,700)}</span>
              <span style={{textAlign:'right'}}>{money(fmt(net),nCol,13.5)}</span></>)}
            <span style={{display:'flex',flexWrap:'wrap',justifyContent:'flex-end',gap:'4px'}}>{status}</span>
            {trash}
            {chevron(open)}
          </div>
        ) : (
          <div {...base} style={{display:'grid',gridTemplateColumns:'36px minmax(0,1fr) auto 40px',gap:'8px',alignItems:'center',padding:'10px 0',borderBottom:open||deleting?'none':'1px solid var(--border-2)',cursor:'pointer',background:rowBg,borderRadius:'8px',transition:'background 0.4s ease'}}>
            <span style={{textAlign:'center',lineHeight:1}}>
              <span style={{display:'block',fontSize:'18px',fontWeight:900,color:fut?'var(--exp-ink)':'var(--ink)'}}>{dt.getDate()}</span>
              <span style={{fontSize:'9.5px',fontWeight:900,letterSpacing:'0.06em',textTransform:'uppercase',color:'var(--quiet)'}}>{dt.toLocaleDateString('en-GB',{month:'short'})}</span>
            </span>
            <span style={{minWidth:0}}>
              <span style={{display:'block',fontSize:'14px',fontWeight:800,color:'var(--ink)',overflowWrap:'anywhere'}}>{e.reason||'Shift'}</span>
              <span style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'4px 6px',marginTop:'3px',fontSize:'12px',fontWeight:600,color:'var(--muted)'}}>{hrs>0&&<span>{fmtHrs(hrs)}</span>}{tags}{status}</span>
            </span>
            <span style={{textAlign:'right'}}>
              {moneyCells || (<><span style={{display:'block'}}>{money(fmt(c.gross),gCol,14,700)}</span><span style={{display:'block',marginTop:'2px'}}>{money(fmt(net),nCol,12.5)}</span></>)}
            </span>
            {trash}
          </div>
        )}
        {confirmStrip}
        {details}
      </div>
    );
  };

  // Column headings over a shift list: full columns on a wide screen,
  // just "Gross / net" over the figures on a phone.
  const shiftHeader = () => shiftCols
    ? <div style={{display:'grid',gridTemplateColumns:SHIFT_COLS,gap:'10px',padding:'10px 4px 6px',borderBottom:'1px solid var(--border)',...label,fontSize:'10px'}}><span>Date</span><span>Reason</span><span style={{textAlign:'right'}}>Hours</span><span style={{textAlign:'right'}}>Gross</span><span style={{textAlign:'right'}}>Net</span><span style={{textAlign:'right'}}>Status</span><span/><span/></div>
    : <div style={{...label,fontSize:'10px',textAlign:'right',padding:'9px 52px 3px 0',borderBottom:'1px solid var(--border-2)'}}>Gross / net</div>;

  const shiftList = m => {
    const list=[...[...m.pE].sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0), ...lateInto(m.p)];
    if (list.length===0) return <div style={{padding:'18px 0 8px',textAlign:'center'}}><div style={{fontSize:'13px',fontWeight:800,color:'var(--ink)'}}>No shifts yet this pay month</div><div style={{fontSize:'11.5px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>Log a shift and it'll show up here</div></div>;
    return <div style={{background:'var(--surface)',border:'1px solid var(--border-2)',borderRadius:'12px',padding:'0 10px'}}>{shiftHeader()}{list.map(e=>shiftLine(e,m))}</div>;
  };

  // ── Old School: the pay month as the original spreadsheet ──
  // One row for every day of the pay month (more if a day has two shifts),
  // the yellow header (which stays put as you scroll), hours under their
  // rate, then P/A and comments, with the old sheet's totals beside or
  // below. Fully submitted shifts go green across the row; a claim still to
  // submit is a red cell (and its date goes red too), and tapping that claim
  // cell marks it submitted (same date picker as the Shifts chips). Any other row opens the shift,
  // an empty day offers to log one. On a phone the sheet scrolls sideways
  // with the Date column pinned. Kept on a white "paper" in both themes so
  // it reads like the sheet.
  const oldSchool = (cPeriod, cEntries) => {
    const byDay = {};
    cEntries.forEach(e=>{ (byDay[e.date]=byDay[e.date]||[]).push(e); });
    const days = [];
    for (let d=new Date(cPeriod.start+'T12:00:00'); localDateStr(d)<=cPeriod.end; d.setDate(d.getDate()+1)) days.push(localDateStr(d));
    const XL = {font:'12.5px/1.2 Arial, Helvetica, sans-serif', ink:'#111', line:'1.5px solid #111', thick:'2.5px solid #111'};
    const TOILC = {background:'#ede9fe',color:'#5b21b6'};
    const OK = {background:'#c6efce',color:'#006100'}, TODO = {background:'#ffc7ce',color:'#9c0006',fontWeight:700,cursor:'pointer'}, PLAN = {color:'#0369a1',fontStyle:'italic'};
    const td = {border:XL.line,padding:'4px 5px',height:'25px',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',background:'#fff',color:XL.ink};
    const pin = {position:'sticky',left:0,zIndex:1,boxShadow:'4px 0 5px -3px rgba(0,0,0,0.35)'};
    const th = {background:'#ffff4d',fontWeight:700,textAlign:'left',padding:'5px',border:XL.line,borderBottom:XL.thick,whiteSpace:'nowrap',color:XL.ink};
    const grp = {background:'#d4d4d8',fontWeight:400,textAlign:'center',border:XL.line,fontSize:'12px',color:'#1f2937'};
    const fmtDay = ds => { const [y,m,d]=ds.split('-'); return `${d}/${m}/${isWide?y:y.slice(2)}`; };
    const num = v => v>0 ? +v.toFixed(2) : '';
    let H=[0,0,0], G=[0,0,0], T=[0,0,0], TB=[0,0,0], paG=0, totN=0;
    const PA={1:{n:0,g:0},2:{n:0,g:0},3:{n:0,g:0}};
    const rows = [];
    days.forEach(ds=>{
      const list = byDay[ds] || [null];
      list.forEach((e,i)=>{
        const today = ds===todayStr;
        const rowBase = today ? {background:'#fff7d6'} : {};
        if (!e) { rows.push(
          <tr key={ds} onClick={()=>setConfirmCreateDay(ds)} style={{cursor:'pointer'}}>
            <td style={{...td,...rowBase,...pin,textAlign:'right',fontWeight:today?700:400}}>{fmtDay(ds)}</td>
            {[0,1,2,3,4,5].map(k=><td key={k} style={{...td,...rowBase}}/>)}
          </tr>); return; }
        const c = calcEntry(e), fut = e.date>todayStr;
        const hrs = [c.h1||0,c.h2||0,c.h3||0], anyH = hrs.some(h=>h>0);
        const hasPA = e.paRate && e.paRate!=='None';
        const otDone = !anyH || isOtSubmitted(e), paDone = !hasPA || isPaSubmitted(e);
        hrs.forEach((h,k)=>{ H[k]+=h; }); G[0]+=c.ot1||0; G[1]+=c.ot2||0; G[2]+=c.ot3||0;
        // TOIL / Mix: the hours taken as time sit in one rate's cell, shown
        // purple ("4 TOIL", or "6 (2 TOIL)" when only part is TOIL).
        const tk = {hours133:0,hours150:1,hours200:2}[c.otRateTier];
        const toilH = tk!==undefined && hrs[tk]>0 ? Math.min(c.toilH||0, hrs[tk]) : 0;
        if (toilH>0) { T[tk]+=toilH; TB[tk]+=c.toilBanked||0; }
        const allToil = toilH>0 && hrs.every((h,k)=>k===tk ? h<=toilH+1e-9 : h===0);
        if (hasPA) { const k=e.paRate.replace(/^PA/,''); if (PA[k]) { PA[k].n++; PA[k].g+=c.pa||0; } paG+=c.pa||0; }
        totN += c.gross>0.005 ? entryNet(e) : 0;
        const all = fut ? PLAN : (otDone&&paDone&&(anyH||hasPA)) ? OK : {};
        const cell = {...td,...rowBase,...all};
        const quick = (ev,parts) => { ev.stopPropagation(); openQuickSubmit(e,parts); };
        const otCell = !fut&&anyH&&!otDone ? TODO : {};
        const paCell = !fut&&hasPA&&!paDone ? TODO : {};
        rows.push(
          <tr key={e.id} ref={el=>{ if(el) entryRefs.current[e.id]=el; }} onClick={()=>startEdit(e)} style={{cursor:'pointer'}} title="Open this shift">
            <td style={{...cell,...pin,textAlign:'right',fontWeight:today?700:(cell.fontWeight||400),...(otCell.cursor||paCell.cursor?{background:TODO.background,color:TODO.color,fontWeight:700}:{})}} title={otCell.cursor||paCell.cursor?'Something on this shift is still to submit':undefined}>{fmtDay(ds)}</td>
            <td style={cell}>{e.reason||'Shift'}{toilH>0&&<span style={{display:'inline-block',marginLeft:'5px',padding:'0 4px',borderRadius:'3px',background:'#7c3aed',color:'#fff',fontSize:'9.5px',fontWeight:700,verticalAlign:'1px'}}>{allToil?'TOIL':'Mix'}</span>}</td>
            {hrs.map((h,k)=>h>0
              ? <td key={k} style={{...cell,...(k===tk&&toilH>0&&!otCell.cursor?TOILC:{}),...otCell}} onClick={otCell.cursor?ev=>quick(ev,{ot:true}):undefined} title={otCell.cursor?'Tap to mark overtime submitted':undefined}>{num(h)}{k===tk&&toilH>0&&<span style={{fontSize:'10px',fontWeight:700}}>{h<=toilH+1e-9?' TOIL':` (${num(toilH)} TOIL)`}</span>}</td>
              : <td key={k} style={cell}/>)}
            <td style={{...cell,...paCell}} onClick={paCell.cursor?ev=>quick(ev,{pa:true}):undefined} title={paCell.cursor?`Tap to mark ${e.paRate} submitted`:undefined}>{hasPA?e.paRate.replace(/^PA/,'Rate '):''}</td>
            <td style={cell}>{e.comments||''}</td>
          </tr>);
      });
    });
    const totH = H[0]+H[1]+H[2], totG = G[0]+G[1]+G[2]+paG;
    const cols = <colgroup><col style={{width:isWide?'110px':'76px'}}/><col style={{width:isWide?'22%':'150px'}}/><col style={{width:'74px'}}/><col style={{width:'74px'}}/><col style={{width:'74px'}}/><col style={{width:isWide?'90px':'70px'}}/><col style={{width:isWide?undefined:'230px'}}/></colgroup>;
    const tableStyle = {borderCollapse:'collapse',tableLayout:'fixed',width:isWide?'100%':'748px',minWidth:'748px',font:XL.font,color:XL.ink};
    // The headings are their own table, stuck under the view switcher while
    // the page scrolls; it follows the sheet's sideways scroll on a phone.
    const sheet = (
      <div style={{minWidth:'min(100%, 560px)',flex:'1 1 560px'}}>
        <div ref={osHeadRef} style={{position:'sticky',top:`${stickyH}px`,zIndex:5,overflow:'hidden',borderTop:XL.thick,borderLeft:XL.thick,borderRight:XL.thick,background:'#fff',boxShadow:'0 6px 8px -5px rgba(0,0,0,0.35)'}}>
          <table style={tableStyle}>{cols}
            <thead>
              <tr><th style={{...pin,background:'#fff',border:'none'}}/><th style={{background:'#fff',border:'none'}}/><th colSpan={3} style={grp}>Hourly Rate</th><th style={{background:'#fff',border:'none'}}/><th style={{background:'#fff',border:'none'}}/></tr>
              <tr><th style={{...th,...pin}}>Date</th><th style={th}>Reason</th><th style={th}>1.33</th><th style={th}>1.5</th><th style={th}>2</th><th style={th}>P/A Rate</th><th style={th}>Comments</th></tr>
            </thead>
          </table>
        </div>
        <div onScroll={ev=>{ if(osHeadRef.current) osHeadRef.current.scrollLeft=ev.currentTarget.scrollLeft; }} style={{overflowX:'auto',borderLeft:XL.thick,borderRight:XL.thick,borderBottom:XL.thick,WebkitOverflowScrolling:'touch'}}>
          <table style={tableStyle}>{cols}
            <tbody>
              {rows}
              {[0,1,2].map(k=><tr key={`f${k}`}>{[0,1,2,3,4,5,6].map(j=><td key={j} style={{...td,background:'#808080',...(j===0?pin:{})}}/>)}</tr>)}
            </tbody>
          </table>
        </div>
      </div>
    );
    // The totals, laid out as on the old sheet: Total Worked by rate, P/A by
    // rate, then gross and net (the app's real net, not a flat 40%).
    const sc = {border:XL.line,padding:'5px 7px',fontVariantNumeric:'tabular-nums',background:'#fff',color:XL.ink};
    const box = {borderCollapse:'collapse',width:'100%',border:XL.thick,font:'13px/1.2 Arial, Helvetica, sans-serif'};
    const yl = {display:'inline-block',background:'#ffff4d',color:XL.ink,fontWeight:700,padding:'3px 8px',minWidth:'140px'};
    const money2 = v => fmtGBP(v);
    const totals = (
      <div style={{font:'13px/1.2 Arial, Helvetica, sans-serif',color:XL.ink,background:'#fff',padding:isWide?'12px':'14px 2px 2px',width:isWide?'300px':undefined,boxSizing:'border-box',flexShrink:0,...(isWide?{border:XL.thick,position:'sticky',top:`${stickyH}px`}:{})}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',margin:'0 0 4px'}}><span style={yl}>Total Worked</span><b style={{paddingRight:'7px'}}>{num(totH)||0}</b></div>
        <table style={box}><tbody>
          {['1.33','1.5','2'].map((r,k)=><tr key={r}><td style={{...sc,textAlign:'right'}}>{r}</td><td style={{...sc,textAlign:'right',fontWeight:700}}>{num(H[k])||0}</td><td style={{...sc,textAlign:'right'}}>{G[k]>0.005?money2(G[k]):'£ -'}</td></tr>)}
        </tbody></table>
        {T[0]+T[1]+T[2]>0&&<>
          <div style={{textAlign:'right',fontSize:'11px',color:'#5b21b6',marginTop:'4px',padding:'0 7px'}}>£ is the paid hours only · {fmtHrs(T[0]+T[1]+T[2])} taken as TOIL</div>
          <div style={{margin:'16px 0 4px'}}><span style={{...yl,background:'#ddd6fe'}}>TOIL</span></div>
          <table style={box}><tbody>
            {['1.33','1.5','2'].map((r,k)=><tr key={r}><td style={{...sc,textAlign:'right'}}>{r}</td><td style={{...sc,textAlign:'right',fontWeight:700}}>{num(T[k])||0}</td><td style={{...sc,textAlign:'right'}}>{fmtHrs(TB[k])} banked</td></tr>)}
          </tbody></table>
          <div style={{textAlign:'right',padding:'5px 7px',fontVariantNumeric:'tabular-nums'}}>{fmtHrs(TB[0]+TB[1]+TB[2])} banked</div>
        </>}
        <div style={{margin:'16px 0 4px'}}><span style={yl}>P/A</span></div>
        <table style={box}><tbody>
          {[1,2,3].map(k=><tr key={k}><td style={sc}>Rate {k}</td><td style={{...sc,textAlign:'right'}}>{PA[k].n}</td><td style={{...sc,textAlign:'right'}}>{money2(PA[k].g)}</td></tr>)}
        </tbody></table>
        <div style={{textAlign:'right',padding:'5px 7px',fontVariantNumeric:'tabular-nums'}}>{money2(paG)}</div>
        <div style={{display:'grid',gridTemplateColumns:'1fr auto',rowGap:'2px',marginTop:'14px',fontWeight:700}}>
          <span style={{padding:'3px 7px'}}>Gross</span><span style={{textAlign:'right',minWidth:'110px',padding:'3px 7px',borderBottom:XL.line}}>{money2(totG)}</span>
          <span style={{padding:'3px 7px'}}>Net</span><span style={{textAlign:'right',padding:'3px 7px',borderBottom:'3px double #111'}}>{money2(totN)}</span>
        </div>
      </div>
    );
    // Phone: one box that scrolls both ways, with the headings stuck to its
    // top and the dates to its left. Everything moves natively in a single
    // scroller, so a sideways swipe is smooth (keeping a separate heading
    // in step from JavaScript lagged a frame behind and looked jittery).
    // It's sized to fill the screen under the view switcher; the totals
    // follow below it.
    const BAND = 22;
    const phSticky = top => ({position:'sticky',top:`${top}px`,zIndex:2});
    const phonePin = {position:'sticky',left:0,zIndex:1,boxShadow:'inset -2px 0 0 #111'};
    if (!isWide) {
      const sheetPhone = (
        <div>
          <div style={{textAlign:'center',fontSize:'11.5px',fontWeight:700,color:'var(--muted)',marginBottom:'8px'}}>Swipe the sheet ← for P/A Rate and Comments</div>
          <div style={{overflow:'auto',maxHeight:`calc(100dvh - ${stickyH}px - 230px)`,minHeight:'320px',border:XL.thick,WebkitOverflowScrolling:'touch',overscrollBehaviorX:'contain',background:'#fff'}}>
            <table style={tableStyle}>{cols}
              <thead>
                <tr style={{height:`${BAND}px`}}><th style={{...phSticky(0),left:0,zIndex:4,background:'#fff',border:'none',padding:0}}/><th style={{...phSticky(0),background:'#fff',border:'none',padding:0}}/><th colSpan={3} style={{...grp,...phSticky(0),padding:'2px 4px'}}>Hourly Rate</th><th style={{...phSticky(0),background:'#fff',border:'none',padding:0}}/><th style={{...phSticky(0),background:'#fff',border:'none',padding:0}}/></tr>
                <tr><th style={{...th,...phSticky(BAND),...phonePin,zIndex:4,boxShadow:'inset -2px 0 0 #111, inset 0 -2px 0 #111'}}>Date</th>{['Reason','1.33','1.5','2','P/A Rate','Comments'].map(h=><th key={h} style={{...th,...phSticky(BAND),boxShadow:'inset 0 -2px 0 #111'}}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows}
                {[0,1,2].map(k=><tr key={`f${k}`}>{[0,1,2,3,4,5,6].map(j=><td key={j} style={{...td,background:'#808080',...(j===0?phonePin:{})}}/>)}</tr>)}
              </tbody>
            </table>
          </div>
        </div>
      );
      return renderOS(sheetPhone);
    }
    return renderOS(sheet);
    function renderOS(sheetEl) { return (
      <div style={{...S.card,padding:isWide?'14px':'10px',marginTop:'2px'}}>
        {/* Totals sit beside the sheet when there's room for both (a full
            computer screen); on a narrower wide screen, such as an unfolded
            phone in landscape, they wrap underneath instead of squashing it. */}
        <div style={isWide?{display:'flex',flexWrap:'wrap',gap:'22px 26px',alignItems:'flex-start'}:{}}>{sheetEl}{totals}</div>
        <div style={{display:'flex',flexWrap:'wrap',gap:'6px 14px',marginTop:'12px',fontSize:'11.5px',fontWeight:600,color:'var(--muted)'}}>
          {[['#c6efce','Submitted'],['#ffc7ce',`Still to submit (${isWide?'click':'tap'} it)`],['#fff7d6','Today']].map(([bg,l])=><span key={l} style={{display:'inline-flex',alignItems:'center',gap:'5px'}}><i style={{display:'inline-block',width:'12px',height:'12px',background:bg,border:'1px solid #111'}}/>{l}</span>)}
          <span style={{color:'var(--exp-ink)',fontStyle:'italic'}}>Planned</span>
        </div>
      </div>
    ); }
  };

  const monthOpened = m => {
    const close = <button type="button" onClick={()=>setExpanded(null)} style={{display:'flex',alignItems:'center',gap:'4px',margin:'10px auto 0',background:'none',border:'none',fontSize:'12.5px',fontWeight:800,color:BRASS,cursor:'pointer',fontFamily:'inherit'}}>Close {payLabel(m.p.month)} <Ico n="cU" s={12} c={BRASS}/></button>;
    return sideBySide ? (
      <div className="accordion-in" style={{padding:'14px 16px 12px',display:'grid',gridTemplateColumns:'260px minmax(0,1fr)',gap:'20px',alignItems:'start'}}>
        {monthMakeUp(m)}<div>{shiftList(m)}{close}</div>
      </div>
    ) : (
      <div className="accordion-in" style={{padding:isWide?'12px 16px':'10px'}}>
        <div style={{maxWidth:isWide?'460px':undefined}}>{monthMakeUp(m)}</div><div style={{marginTop:'10px'}}>{shiftList(m)}</div>{close}
      </div>
    );
  };

  // ── The year: headline card, then a line per month ──
  const monthsView = infos => {
    // Nothing logged in this tax year yet: one friendly message instead of a
    // headline of £0.00s and a line per empty month.
    // A new pay year with claims from last year still to submit says so,
    // instead of "No overtime yet", and points to where they are.
    if (fyEntries.length===0 && carmsOutstanding.totalClaims>0) { const n=carmsOutstanding.totalClaims; return (
      <div style={{...S.card,padding:'34px 20px',textAlign:'center'}}>
        <div style={{width:'46px',height:'46px',borderRadius:'50%',background:'var(--tint-red)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 12px'}}><Ico n="send" s={20} c="var(--text-red-deep)" w={2.2}/></div>
        <div style={{fontSize:'16px',fontWeight:900,color:'var(--ink)'}}>Nothing logged in this pay year yet</div>
        <div style={{fontSize:'13px',fontWeight:600,color:'var(--muted)',margin:'4px auto 16px',maxWidth:'38ch'}}>You still have {n} claim{n!==1?'s':''} from earlier shifts to submit ({fmtGBP(carmsOutstanding.totalAmount)}). Once submitted, {n!==1?'they show':'it shows'} here in the pay month {n!==1?'they are':'it is'} paid in.</div>
        <button type="button" onClick={()=>setTab('carms')} style={{display:'inline-flex',alignItems:'center',gap:'6px',background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'10px 18px',fontSize:'13.5px',fontWeight:800,cursor:'pointer',fontFamily:'inherit'}}>Go to Awaits Submission</button>
      </div>
    ); }
    if (fyEntries.length===0) return (
      <div style={{...S.card,padding:'34px 20px',textAlign:'center'}}>
        <div style={{width:'46px',height:'46px',borderRadius:'50%',background:'var(--tint-brass)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 12px'}}><Ico n="list" s={20} c={BRASS} w={2.2}/></div>
        <div style={{fontSize:'16px',fontWeight:900,color:'var(--ink)'}}>No overtime yet</div>
        <div style={{fontSize:'13px',fontWeight:600,color:'var(--muted)',margin:'4px auto 16px',maxWidth:'34ch'}}>Log your first shift and each pay month's gross, net and hours will show up here.</div>
        <button type="button" onClick={()=>setTab('add')} style={{display:'inline-flex',alignItems:'center',gap:'6px',background:BRASS,color:'#fff',border:'none',borderRadius:'11px',padding:'10px 18px',fontSize:'13.5px',fontWeight:800,cursor:'pointer',fontFamily:'inherit'}}><Ico n="plus" s={14} c="#fff" w={2.6}/>Log overtime</button>
      </div>
    );
    // Every pay month is listed, empty ones included, so the whole year shows at a glance.
    const shown = infos;
    const later = infos.filter(m => !shown.includes(m));
    // Newest first on phone and computer, so the current pay month sits at the top.
    const rows = [...shown].reverse();
    const T = shown.reduce((a,m)=>({hrs:a.hrs+m.sp.sub+m.sp.pend, n:a.n+m.sp.nSub+m.sp.nPend, g:a.g+m.totG, net:a.net+m.totN}), {hrs:0,n:0,g:0,net:0});
    const EY = totals.expectedYear;
    const exOf = m => { const ex = totals.expected?.[m.idx]; return ex&&ex.n>0 ? ex : null; };
    const fy = String(PAY_PERIODS[0].month).split(' ')[1];

    // One chart for the year, above the month list: a column per pay month,
    // stacked submitted (green), still to submit (red) and planned (striped
    // blue), so the year's shape and any waiting money show in one place and
    // the month lines below stay plain. A column opens its month. On a
    // computer, hovering one shows what's in it.
    const tsOf = m => { const t = totals.toSubmit?.[m.idx]; return t&&t.gross>0.005 ? t : null; };
    const colTot = m => m.totG + (tsOf(m)?.gross||0) + (exOf(m)?.gross||0);
    const chartMax = Math.max(1, ...infos.map(colTot));
    const PLAN_STRIPE = 'repeating-linear-gradient(135deg, var(--exp) 0 4px, color-mix(in srgb, var(--exp) 50%, white) 4px 8px)';
    const tipRow = (sw,lbl,sub,gv,nv,col) => <div style={{display:'grid',gridTemplateColumns:'14px minmax(0,1fr) 78px 78px',columnGap:'8px',alignItems:'center',padding:'4px 0'}}>
      <span style={{width:'10px',height:'10px',borderRadius:'3px',background:sw||'transparent'}}/>
      <span style={{minWidth:0,fontSize:'12px',fontWeight:800,color:col||'var(--ink)'}}>{lbl}{sub&&<span style={{display:'block',fontSize:'10.5px',fontWeight:600,color:'var(--quiet)'}}>{sub}</span>}</span>
      <span style={{fontFamily:MONO,fontSize:'12.5px',fontWeight:700,color:col==='var(--muted)'?'var(--muted)':'var(--text-navy)',textAlign:'right',whiteSpace:'nowrap'}}>{gv}</span>
      <span style={{fontFamily:MONO,fontSize:'12.5px',fontWeight:700,color:col==='var(--muted)'?'var(--muted)':GRN,textAlign:'right',whiteSpace:'nowrap'}}>{nv}</span>
    </div>;
    // Opens below its column (above, the sticky header covers it), kept
    // inside the card at either end of the year.
    const colTip = (m, i) => { const ex=exOf(m), ts=tsOf(m), hrs=m.sp.sub+m.sp.pend, nSh=m.sp.nSub+m.sp.nPend, ot=m.pb.ot, pa=m.pb.pa;
      const parts = [ot>0.005&&`Overtime ${fmtGBP(ot)}`, pa>0.005&&`PA ${fmtGBP(pa)}`].filter(Boolean).join(' · ');
      const side = i<2 ? {left:0} : i>9 ? {right:0} : {left:'50%',transform:'translateX(-50%)'};
      return <div role="tooltip" style={{position:'absolute',top:'calc(100% + 6px)',...side,zIndex:20,width:'340px',background:'var(--surface)',border:'1px solid var(--border)',borderRadius:'12px',boxShadow:'0 10px 30px rgba(15,23,42,0.18)',padding:'10px 12px 8px',pointerEvents:'none',textAlign:'left'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:'8px',paddingBottom:'6px',borderBottom:'1px solid var(--border-2)',marginBottom:'2px'}}>
          <span style={{fontSize:'13px',fontWeight:900,color:'var(--ink)'}}>{payLabel(m.p.month)}</span>
          <span style={{display:'flex',gap:'24px',...label}}><span>Gross</span><span>Net</span></span>
        </div>
        {tipRow(GRN,'Submitted',parts||null,fmtGBP(m.totG),fmtGBP(m.totN))}
        {ts&&tipRow('#dc2626','To submit',`${ts.n} claim${ts.n!==1?'s':''}`,fmtGBP(ts.gross),fmtGBP(ts.net),'var(--text-red-deep)')}
        {ex&&tipRow('var(--exp)','Planned',`${ex.n} shift${ex.n!==1?'s':''} · ${fmtHrs(ex.hrs)}`,fmtGBP(ex.gross),fmtGBP(ex.net),'var(--exp-ink)')}
        {hrs>0&&<div style={{fontSize:'11px',fontWeight:600,color:'var(--quiet)',borderTop:'1px solid var(--border-2)',marginTop:'4px',paddingTop:'6px'}}>{fmtHrs(hrs)} worked over {nSh} shift{nSh!==1?'s':''}</div>}
      </div>; };
    const H = isWide ? 120 : 84;
    const yearChart = (
      <div style={{...S.card,padding:isWide?'14px 18px 12px':'12px 12px 10px',marginBottom:'10px'}}>
        <div style={{display:'flex',flexWrap:'wrap',justifyContent:'space-between',alignItems:'baseline',gap:'4px 12px',marginBottom:'10px'}}>
          <span style={{fontSize:'12.5px',fontWeight:900,color:'var(--ink)'}}>By pay month</span>
          <span style={{display:'flex',flexWrap:'wrap',gap:'4px 10px',fontSize:'11px',fontWeight:700,color:'var(--muted)'}}>
            {[[GRN,'Submitted'],[RED,'To submit'],['var(--exp)','Planned']].map(([c,t])=><span key={t} style={{display:'inline-flex',alignItems:'center',gap:'4px'}}><i style={{width:'9px',height:'9px',borderRadius:'3px',background:c}}/>{t}</span>)}
          </span>
        </div>
        <div style={{display:'flex',alignItems:'flex-end',gap:isWide?'6px':'3px'}}>
          {infos.map((m,i)=>{ const ts=tsOf(m), ex=exOf(m), tot=colTot(m), isCurr=m.idx===currPeriodIdx;
            const seg = (v,bg) => v>0.005 && <i style={{display:'block',height:`${v/chartMax*H}px`,background:bg}}/>;
            return (
              <button key={m.p.month} type="button" aria-label={`${payLabel(m.p.month)}: ${fmtGBP(tot)}`} onClick={()=>{ setHoverM(null); jumpTo(m.p.month); }}
                onMouseEnter={isWide?()=>setHoverM(m.idx):undefined} onMouseLeave={isWide?()=>setHoverM(h=>h===m.idx?null:h):undefined}
                style={{position:'relative',flex:'1 1 0',minWidth:0,display:'flex',flexDirection:'column',alignItems:'center',gap:'4px',background:'none',border:'none',padding:0,cursor:'pointer',fontFamily:'inherit'}}>
                {isWide&&<span style={{fontFamily:MONO,fontSize:'10.5px',fontWeight:700,color:'var(--muted)',visibility:tot>0.005?'visible':'hidden'}}>{fmtGBP(Math.round(tot)).replace('.00','')}</span>}
                <span style={{height:`${H}px`,width:isWide?'46%':'70%',display:'flex',flexDirection:'column-reverse',borderRadius:'5px',overflow:'hidden',background:'var(--surface-2)',outline:hoverM===m.idx?`2px solid color-mix(in srgb, ${BRASS} 60%, transparent)`:'none'}}>
                  {seg(m.totG,GRN)}{ts&&seg(ts.gross,RED)}{ex&&seg(ex.gross,PLAN_STRIPE)}
                </span>
                <span style={{fontSize:isWide?'11px':'9.5px',fontWeight:isCurr?900:800,color:isCurr?BRASS:'var(--quiet)'}}>{String(m.p.short||m.p.month).slice(0,3)}</span>
                {isWide&&hoverM===m.idx&&tot>0.005&&colTip(m,i)}
              </button>);
          })}
        </div>
      </div>
    );

    const big = (lbl,v,col,sub,subCol='var(--exp-ink)') => <div style={{minWidth:0}}>
      <div style={label}>{lbl}</div>
      <div style={{fontFamily:MONO,fontSize:isWide?'24px':'18px',fontWeight:700,color:col,marginTop:'2px',whiteSpace:'nowrap'}}>{v}</div>
      {sub&&<div style={{fontFamily:/£/.test(sub)?MONO:undefined,fontSize:'11.5px',fontWeight:700,color:subCol,marginTop:'2px',whiteSpace:'nowrap'}}>{sub}</div>}
    </div>;

    const monthLine = m => {
      const {p, idx, sp, totG, totN} = m;
      const isCurr=idx===currPeriodIdx, open=expanded===p.month, ex=exOf(m), empty=isEmpty(m);
      const name = <span style={{display:'flex',alignItems:'center',gap:'7px',minWidth:0,fontWeight:800,fontSize:'14.5px',color:'var(--ink)'}}><span>{payLabel(p.month)}</span>{isCurr&&nowTag}</span>;
      // Planned money gets its own line rather than being cut off at the end of this one.
      const sub = <div style={{fontSize:'11.5px',fontWeight:600,color:'var(--quiet)',marginTop:'2px'}}>{empty?shiftsTxt(m):(sp.nSub+sp.nPend===0&&!sp.nPlan)?'Claims from earlier shifts':`${fmtHrs(sp.sub+sp.pend)} · ${shiftsTxt(m)}`}{ex&&!(empty&&sp.nPlan>0)&&<span style={{display:'block',color:'var(--exp-ink)',fontWeight:700,marginTop:'1px'}}>+{fmtGBP(ex.gross)} planned</span>}</div>;
      const lineStyle = {cursor:'pointer',padding:'11px 8px',borderBottom:open?'none':'1px solid var(--border-2)',background:open?'var(--surface-2)':isCurr?'var(--tint-brass)':'transparent',borderRadius:open?'12px 12px 0 0':isCurr?'10px':0,boxShadow:isCurr&&!open?`inset 3px 0 0 ${BRASS}`:'none'};
      return (
        <div key={p.month} ref={el=>monthRefs.current[p.month]=el}>
          <div {...pressable(()=>toggleMonth(m))} aria-expanded={open} className="tap-row" style={lineStyle}>
            {rowCols ? (
              <div style={{display:'grid',gridTemplateColumns:MONTH_COLS,gap:'14px',alignItems:'center'}}>
                <span style={{minWidth:0}}>{name}{sub}</span>
                <span style={{textAlign:'right'}}>{empty?dash:money(fmtGBP(totG),'var(--text-navy)',14.5,700)}</span>
                <span style={{textAlign:'right'}}>{empty?dash:money(fmtGBP(totN),GRN,13.5)}</span>
                <span style={{display:'flex',justifyContent:'flex-end'}}>{monthStatus(m)}</span>
                {chevron(open)}
              </div>
            ) : (<>
              <div style={{display:'flex',alignItems:'flex-start',gap:'8px'}}>
                <span style={{flex:1,minWidth:0}}>{name}{sub}</span>
                <span style={{textAlign:'right',flexShrink:0}}>
                  {empty ? <span style={{fontSize:'12.5px',fontWeight:700,color:'var(--quiet)'}}>—</span> : <span>{money(fmtGBP(totG),'var(--text-navy)',14.5,700)}<span style={{display:'block',textAlign:'right',marginTop:'2px'}}>{money(fmtGBP(totN),GRN,12.5)}</span></span>}
                </span>
                <span style={{paddingTop:'3px'}}>{chevron(open)}</span>
              </div>
              {monthStatus(m)&&<div style={{display:'flex',justifyContent:'flex-end',marginTop:'6px',marginRight:'36px'}}>{monthStatus(m)}</div>}
            </>)}
          </div>
          {open&&<div style={{borderRadius:'0 0 12px 12px',marginBottom:'8px',border:'1px solid var(--border-2)',borderTop:'none',background:'var(--surface)'}}>{monthOpened(m)}</div>}
        </div>
      );
    };

    // Past months with nothing in them fold into one quiet line (tap to show).
    const foldable = () => false;
    const blocks = [];
    rows.forEach(m => { const last=blocks[blocks.length-1]; if (foldable(m)) { if (last&&last.fold) last.ms.push(m); else blocks.push({fold:true, ms:[m]}); } else blocks.push({m}); });
    const foldLine = ms => { const oldest=ms[ms.length-1];
      return <button key={'fold-'+ms[0].p.month} type="button" onClick={()=>setShowEmpty(true)} className="tap-row" style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'8px',width:'100%',padding:'11px 8px',background:'none',border:'none',borderBottom:'1px solid var(--border-2)',fontFamily:'inherit',fontSize:'13px',fontWeight:600,color:'var(--quiet)',cursor:'pointer',textAlign:'left'}}>
        <span>{ms.length>1?`${String(oldest.p.month).split(' ')[0]} – ${payLabel(ms[0].p.month)}`:payLabel(ms[0].p.month)}</span>
        <span style={{display:'inline-flex',alignItems:'center',gap:'5px'}}>Nothing logged{chevron(false)}</span>
      </button>; };
    const yearSub = <div style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',marginTop:isWide?'4px':'9px'}}>{T.n} shift{T.n!==1?'s':''}{EY?.n>0&&<> · <span style={{color:'var(--exp-ink)',fontWeight:800}}>+{fmtGBP(EY.gross)} planned</span></>}</div>;
    return (<>
      <div style={{...S.card,padding:isWide?'16px 20px':'14px 16px',marginBottom:'10px'}}>
        <div style={isWide?{display:'flex',alignItems:'center',gap:'40px'}:undefined}>
          <div style={{minWidth:0,flexShrink:0}}>
            <div style={{fontWeight:900,fontSize:'14.5px',color:'var(--ink)'}}>Tax year {fy}/{String(Number(fy)+1).slice(-2)} so far</div>
            {isWide&&yearSub}
          </div>
          <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:'10px',marginTop:isWide?0:'10px',flex:1}}>
            {big('Gross',fmtGBP(T.g),'var(--text-navy)')}
            {big('Net',fmtGBP(T.net),GRN)}
            {big('Hours',fmtHrs(T.hrs),'var(--ink)')}
          </div>
        </div>
        {!isWide&&yearSub}
      </div>
      {yearChart}
      <div ref={listRef} style={{...S.card,padding:isWide?'8px 16px 10px':'4px 10px 6px'}}>
        {rowCols&&<div style={{display:'grid',gridTemplateColumns:MONTH_COLS,gap:'14px',padding:'6px 8px 7px',borderBottom:'1px solid var(--border)',...label,fontSize:'10px'}}><span>Pay month</span><span style={{textAlign:'right'}}>Gross</span><span style={{textAlign:'right'}}>Net</span><span style={{textAlign:'right'}}>Status</span><span/></div>}
        {/* Months still to come with nothing in them sit above the newest month. */}
        {later.length>0&&<div style={{display:'flex',justifyContent:'space-between',gap:'8px',padding:'11px 8px',borderBottom:'1px solid var(--border-2)',fontSize:'13px',fontWeight:600,color:'var(--quiet)'}}><span>{later.length>1?`${String(later[0].p.month).split(' ')[0]} – ${payLabel(later[later.length-1].p.month)}`:payLabel(later[0].p.month)}</span><span>Nothing yet</span></div>}
        {blocks.map(b=>b.fold?foldLine(b.ms):monthLine(b.m))}
      </div>
    </>);
  };

  return (
    <div className={animClass} style={{padding:'14px',paddingBottom:'calc(96px + env(safe-area-inset-bottom))'}}>
      {/* Heading sits in normal flow, like every other tab's — it scrolls
          away with the page instead of living inside the sticky group
          below. It used to be the sticky div's own first child, sharing
          that div's tinted/blurred backdrop with no visual break before
          the Calendar/List toggle immediately under it — which read as
          the heading being the toggle card's own title bar rather than
          the page's heading. Only the actually-functional bit (the view
          toggle and month pills) needs to stay pinned while scrolling. ── */}
      <h2 style={{fontSize:'19px',fontWeight:900,color:'var(--ink)',margin:'0 0 12px',letterSpacing:'-0.5px'}}>Summary</h2>

      {/* Sticky header — toggle and month pills float together. Rounded
          and bordered like every other card in the app (S.card's own
          18px radius) rather than a flush, hard-cornered strip — the
          frosted blur/tint is kept (this still wants to read as glass,
          not a solid card, since content scrolls underneath it while
          pinned), just given the same edges as everything else. Sitting
          inside the tab's own 14px page padding already insets it
          exactly like any other card, including while stuck — sticky
          only affects its vertical position, not its width. ── */}
      <div ref={stickyRef} style={{position:'sticky',top:0,zIndex:20,background:'rgba(var(--surface-2-rgb),0.82)',backdropFilter:'blur(16px) saturate(1.5)',WebkitBackdropFilter:'blur(16px) saturate(1.5)',borderRadius:'18px',border:'1px solid var(--border-2)',boxShadow:'0 1px 6px rgba(0,0,0,0.05)',overflow:'hidden',paddingTop:'10px',paddingBottom:'8px',paddingLeft:'12px',paddingRight:'12px',marginBottom:'6px'}}>
        {/* Three plain views: Calendar, Shifts (was "Compact") and Months
            (was "List"), named for what each shows. The default view carries
            a star in the switch; any other view offers a button to make it
            the default. */}
        {(()=>{
          const views = [
            {id:'calendar', lbl:'Pay periods', icon:'cal',   go:()=>{ setBreakdownView('calendar'); setCalPeriodIdx(currPeriodIdx>=0?currPeriodIdx:0); if(mainRef.current) mainRef.current.scrollTo({top:0,behavior:'auto'}); }},
            {id:'list',     lbl:'Year',     icon:'list',  go:()=>{ setBreakdownView('list'); setExpanded(currPeriodIdx>=0?PAY_PERIODS[currPeriodIdx].month:null); if(mainRef.current) mainRef.current.scrollTo({top:0,behavior:'auto'}); }},
            {id:'sheet',    lbl:'Old School', icon:'doc', go:()=>{ setBreakdownView('sheet'); setCalPeriodIdx(currPeriodIdx>=0?currPeriodIdx:0); if(mainRef.current) mainRef.current.scrollTo({top:0,behavior:'auto'}); }},
          ];
          const current = views.find(v=>v.id===breakdownView) || views[0];
          const isDefault = defaultBreakdownView===breakdownView;
          return (<>
            <SegSlider activeKey={breakdownView} trackStyle={{display:'flex',background:'var(--chip-bg)',borderRadius:'14px',padding:'4px',boxShadow:'0 4px 14px rgba(15,23,42,0.08)'}} indicatorStyle={{background:BRASS,borderRadius:'11px',boxShadow:`0 2px 8px color-mix(in srgb, ${BRASS} 35%, transparent)`}}>
              {views.map(v=>{
                const on = breakdownView===v.id, isDef = defaultBreakdownView===v.id;
                return (
                <button key={v.id} type="button" data-seg-key={v.id} aria-pressed={on} aria-label={`${v.lbl}${isDef?' (default view)':''}`} onClick={v.go} style={{position:'relative',zIndex:1,flex:1,padding:'7px 3px 6px',borderRadius:'11px',border:'none',fontWeight:900,fontSize:'12px',fontFamily:'inherit',cursor:'pointer',background:'transparent',color:on?'#fff':'var(--muted)',transition:'color 0.15s',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:'3px'}}>
                  {/* A small star marks the default view, whichever view is open. Icons
                      only on a computer: four labels need the room on a phone. */}
                  <span style={{display:'flex',alignItems:'center',gap:'5px',whiteSpace:'nowrap'}}>{isWide&&<Ico n={v.icon} s={12} c={on?'#fff':'var(--muted)'} w={2.5}/>}{v.lbl}{false&&isDef&&<span aria-hidden="true" style={{fontSize:'11px',opacity:0.85}}>★</span>}</span>
                </button>
                );
              })}
            </SegSlider>
            {/* Only offered when the open view isn't already the default. */}
            {false&&!isDefault&&<div style={{display:'flex',justifyContent:'center',marginTop:'8px'}}>
              <button type="button" onClick={()=>{ setDefaultBreakdownView(breakdownView); dualWrite(KEYS.defaultBreakdownView,breakdownView); }} style={{display:'inline-flex',alignItems:'center',gap:'6px',background:'var(--surface)',border:`1.5px dashed color-mix(in srgb, ${BRASS} 55%, transparent)`,borderRadius:'20px',padding:'6px 13px',fontSize:'12px',fontWeight:800,color:BRASS,cursor:'pointer',fontFamily:'inherit'}}>
                ★ {isWide?'Click':'Tap'} to make {current.lbl} your default view
              </button>
            </div>}
          </>);
        })()}

        {/* month jump pills — part of the sticky header in List View.
            On desktop, boxed to match the Calendar/List toggle above
            rather than floating loose in the open page. */}
        {breakdownView==='list'&&(
          <div style={isWide?{background:'var(--surface-2)',border:'1px solid var(--border-2)',borderRadius:'14px',padding:'10px 14px',marginTop:'8px'}:{}}>
          <div className="month-pills" style={{display:'flex',gap:'3px',paddingTop:isWide?0:'8px',justifyContent:'center'}}>
            {PAY_PERIODS.map((p,idx)=>{
              const isCurr=idx===currPeriodIdx, isOpen=expanded===p.month;
              // Matches Calendar View's own guarantee that exactly one
              // pill always reads as "active" — falls back to the
              // current period when nothing's been manually expanded,
              // rather than leaving every pill unselected once a card
              // gets collapsed.
              const isActive = expanded===null ? isCurr : isOpen;
              const hasOutstanding = carmsOutstanding.groups.some(g=>g.periodIdx===idx);
              return(
                // flex:1 with minWidth:0 lets all twelve periods share the
                // row evenly and fit without horizontal scrolling, rather
                // than each sizing to its own text and overflowing.
                <button key={p.short} onClick={()=>jumpTo(p.month)} style={{flex:'1 1 0',minWidth:0,padding:isWide?'5px 4px':'5px 0',borderRadius:'14px',border:isActive?`1.5px solid ${BRASS}`:hasOutstanding?'1px solid var(--border-2)':isCurr?`1.5px solid ${BRASS}`:'1px solid var(--border-2)',background:hasOutstanding?'var(--tint-red)':isActive?BRASS:isCurr?'var(--tint-brass)':'var(--surface)',color:hasOutstanding?'var(--text-red-deep)':isActive?'#fff':isCurr?BRASS:'var(--muted)',fontSize:isWide?'12px':'10.5px',fontWeight:900,cursor:'pointer',fontFamily:'inherit',whiteSpace:'nowrap',transition:'all 0.14s',textAlign:'center',overflow:'hidden'}}>
                  {isWide ? p.short : p.short.slice(0,3)}
                </button>
              );
            })}
          </div>
          </div>
        )}

        {/* month pills — Calendar View equivalent, selects the period
            being viewed. Same boxed treatment on desktop as List View
            above, for consistency between the two. Compact reuses this
            exact block (and calPeriodIdx) rather than getting its own —
            both are "one period at a time" views, unlike List's stack of
            twelve independently-expandable cards. */}
        {(breakdownView==='calendar'||breakdownView==='sheet')&&(
          <div style={isWide?{background:'var(--surface-2)',border:'1px solid var(--border-2)',borderRadius:'14px',padding:'10px 14px',marginTop:'8px'}:{}}>
          <div className="month-pills" style={{display:'flex',gap:'3px',paddingTop:isWide?0:'8px',justifyContent:'center'}}>
            {PAY_PERIODS.map((p,idx)=>{
              const isCurr=idx===currPeriodIdx;
              const isSel=(calPeriodIdx===null?currPeriodIdx:calPeriodIdx)===idx;
              const hasOutstanding = carmsOutstanding.groups.some(g=>g.periodIdx===idx);
              return(
                <button key={p.short} onClick={()=>{ setCalPeriodIdx(idx); if(mainRef.current) mainRef.current.scrollTo({top:0,behavior:'smooth'}); }} style={{flex:'1 1 0',minWidth:0,padding:isWide?'5px 4px':'5px 0',borderRadius:'14px',border:isSel?`1.5px solid ${BRASS}`:hasOutstanding?'1px solid var(--border-2)':isCurr?`1.5px solid ${BRASS}`:'1px solid var(--border-2)',background:hasOutstanding?'var(--tint-red)':isSel?BRASS:isCurr?'var(--tint-brass)':'var(--surface)',color:hasOutstanding?'var(--text-red-deep)':isSel?'#fff':isCurr?BRASS:'var(--muted)',fontSize:isWide?'12px':'10.5px',fontWeight:900,cursor:'pointer',fontFamily:'inherit',whiteSpace:'nowrap',transition:'all 0.14s',textAlign:'center',overflow:'hidden'}}>
                  {isWide ? p.short : p.short.slice(0,3)}
                </button>
              );
            })}
          </div>
          </div>
        )}
      </div>

      {/* key={breakdownView} forces a full remount on every List↔Calendar
          switch, purely so .fi's fade-in replays — the SegSlider pill up
          top already slides between the two, but the content underneath
          used to hard-cut with no transition of its own at all. Both
          branches are prop-driven (nothing keeps state across the switch
          that a remount would lose), so this is safe. ── */}
      <div key={breakdownView} className="fi">
      {breakdownView==='list' ? (()=>{
      const infos = PAY_PERIODS.map((p,idx)=>periodCalc(p,idx));
      return monthsView(infos);
      })() : breakdownView==='sheet' ? (()=>{
        const cIdx = calPeriodIdx===null ? currPeriodIdx : calPeriodIdx;
        const cPeriod = PAY_PERIODS[cIdx>=0?cIdx:0];
        const cEntries = fyEntries.filter(e=>e.date>=cPeriod.start&&e.date<=cPeriod.end).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
        return (<>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',padding:'2px 3px 10px'}}>
            <div style={{fontWeight:900,fontSize:'16px',color:'var(--ink)',letterSpacing:'-0.3px'}}>{payLabel(cPeriod.month)}</div>
            <div style={{fontFamily:MONO,fontSize:'10.5px',fontWeight:600,color:'var(--quiet)'}}>Shifts {fmtD(cPeriod.start)} – {fmtD(cPeriod.end)}</div>
          </div>
          {oldSchool(cPeriod, cEntries)}
        </>);
      })() : breakdownView==='compact' ? (
      <>
      {/* ══════════════════ COMPACT VIEW — one period, dense rows ══════════════════
          Deliberately doesn't render renderFYTotalsCard() below, unlike
          Calendar — this view's whole point is showing just the selected month, and the
          financial-year archive card belongs to a different question than
          "what happened in this period". ── */}
      {(()=>{
        const cIdx = calPeriodIdx===null ? currPeriodIdx : calPeriodIdx;
        const cPeriod = PAY_PERIODS[cIdx];
        const cEntries = fyEntries.filter(e=>e.date>=cPeriod.start&&e.date<=cPeriod.end);
        const pb = totals.periodBreakdown[cIdx];
        const list = [...[...cEntries].sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0), ...lateInto(cPeriod)];
        const head = (
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',padding:'2px 3px 10px'}}>
            <div style={{fontWeight:900,fontSize:'16px',color:'var(--ink)',letterSpacing:'-0.3px'}}>{payLabel(cPeriod.month)}</div>
            <div style={{fontFamily:MONO,fontSize:'10.5px',fontWeight:600,color:'var(--quiet)'}}>Shifts {fmtD(cPeriod.start)} – {fmtD(cPeriod.end)}</div>
          </div>
        );
        if (list.length===0) return (<>
          {head}
          <div style={{textAlign:'center',padding:'20px 10px 24px'}}>
            <div style={{width:'40px',height:'40px',borderRadius:'50%',background:'var(--tint-blue)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 10px'}}>
              <Ico n="cal" s={18} c="#1e40af" w={2}/>
            </div>
            <div style={{fontSize:'13px',fontWeight:800,color:'var(--ink)',marginBottom:'3px'}}>No shifts in this pay month</div>
            <div style={{fontSize:'11px',color:'var(--quiet)',fontWeight:600}}>Shifts you log between {fmtD(cPeriod.start)} and {fmtD(cPeriod.end)} show up here.</div>
          </div>
        </>);

        // The month at a glance, above its shifts: submitted (the month's
        // real pay), still to submit, and planned, each gross and net.
        const sp = hrsSplit(cEntries), ts = totals.toSubmit?.[cIdx] || {gross:0,net:0,n:0}, ex = totals.expected?.[cIdx] || {gross:0,net:0,n:0};
        const sw = submitWindow(cPeriod.end);
        // A month's pay can include claims for shifts listed under another
        // month (claimed late), and a shift here can be paid in a later
        // month. Say so, so the submitted figure still tallies.
        const shown = new Set(list.map(e=>e.id));
        const inPb = new Set(pb.parts.map(x=>`${x.entry.id}:${x.kind}`));
        const carriedIn = pb.parts.filter(x=>!shown.has(x.entry.id)&&!x.entry.toilExpiry).reduce((a,x)=>a+x.amount,0);
        const toilPaid = pb.parts.filter(x=>x.entry.toilExpiry).reduce((a,x)=>a+x.amount,0);
        const paidElsewhere = cEntries.reduce((a,e)=>{ if (e.date>todayStr) return a; const c=calcEntry(e);
          return a + (c.h1+c.h2+c.h3>0&&c.ot>0&&isOtSubmitted(e)&&!inPb.has(`${e.id}:ot`)?c.ot:0) + (c.pa>0&&isPaSubmitted(e)&&!inPb.has(`${e.id}:pa`)?c.pa:0); },0);
        const notes = [toilPaid>0.005&&`Submitted includes ${fmtGBP(toilPaid)} of expired TOIL, paid as overtime (see TOIL).`, carriedIn>0.005&&`Submitted includes ${fmtGBP(carriedIn)} submitted this month for shifts listed under an earlier month.`, paidElsewhere>0.005&&`${fmtGBP(paidElsewhere)} of the submitted money on these shifts is paid in another month.`].filter(Boolean);
        const PLAN_BAR = 'repeating-linear-gradient(135deg, var(--exp) 0 6px, color-mix(in srgb, var(--exp) 55%, white) 6px 12px)';
        const tiles = [
          {key:'sub', k:isWide?`Submitted · ${payLabel(cPeriod.month)}`:'Submitted', g:pb.combinedGross, n:pb.combinedNet, more:fmtHrs(sp.sub), bg:'var(--tint-green)', kc:'var(--text-green-deep)', gc:'var(--text-navy)', nc:GRN, bar:GRN, show:true},
          {key:'todo', k:isWide&&cPeriod.end>=todayStr?`To submit by ${sw?.byShort}`:'To submit', g:ts.gross, n:ts.net, more:`${ts.n} claim${ts.n!==1?'s':''}`, bg:'var(--tint-red)', kc:'var(--text-red-deep)', gc:'var(--text-red-deep)', nc:'var(--text-red-deep)', bar:RED, show:ts.gross>0.005, go:true},
          {key:'plan', k:'Planned', g:ex.gross, n:ex.net, more:`${ex.n} shift${ex.n!==1?'s':''}`, bg:'var(--exp-tint)', kc:'var(--exp-ink)', gc:'var(--exp-ink)', nc:'var(--exp)', bar:PLAN_BAR, show:ex.n>0},
        ].filter(t=>t.show);
        const allG = tiles.reduce((a,t)=>a+t.g,0), allN = tiles.reduce((a,t)=>a+t.n,0), allH = sp.sub+sp.pend+sp.plan;
        const when = ts.gross>0.005 ? (cPeriod.end<todayStr ? ` · submit now, paid in ${submitWindow(todayStr)?.month||'a later month'}` : ` · submit by ${sw?.byShort} for ${payLabel(cPeriod.month)}`) : '';
        const tile = t => {
          const inner = (<>
            <span style={{display:'block',fontSize:'10px',fontWeight:900,letterSpacing:'0.06em',textTransform:'uppercase',color:t.kc}}>{t.k}{t.go?' ›':''}</span>
            <span style={{display:'block',fontFamily:MONO,fontSize:isWide?'18px':'15px',fontWeight:700,color:t.gc,marginTop:'1px',whiteSpace:'nowrap'}}>{fmtGBP(t.g)}</span>
            <span style={{display:'block',fontFamily:MONO,fontSize:'11px',fontWeight:700,color:t.nc,marginTop:'1px',whiteSpace:'nowrap'}}>{fmtGBP(t.n)} net{isWide?` · ${t.more}`:''}</span>
          </>);
          const box = {display:'block',minWidth:0,background:t.bg,borderRadius:'10px',padding:'7px 9px',textAlign:'left'};
          return t.go
            ? <button key={t.key} type="button" className="tap-row" onClick={()=>{ setTab('carms'); setPulsePeriodIdx(cIdx); }} style={{...box,border:'none',fontFamily:'inherit',cursor:'pointer'}}>{inner}</button>
            : <div key={t.key} style={box}>{inner}</div>;
        };
        return (<>
          {head}
          <div style={{...S.card,padding:'12px 14px'}}>
            {allG>0.005&&tiles.length>1&&(
              <div role="img" aria-label={tiles.map(t=>`${t.k} ${fmtGBP(t.g)}`).join(', ')} style={{display:'flex',height:'8px',borderRadius:'5px',overflow:'hidden',marginBottom:'10px',background:'var(--chip-bg)'}}>
                {tiles.map(t=><i key={t.key} style={{display:'block',width:`${(t.g/allG)*100}%`,background:t.bar}}/>)}
              </div>
            )}
            <div style={{display:'grid',gridTemplateColumns:`repeat(${isWide?Math.max(3,tiles.length):tiles.length},minmax(0,1fr))`,gap:'8px'}}>{tiles.map(tile)}</div>
            <div style={{fontSize:'11.5px',fontWeight:600,color:'var(--quiet)',marginTop:'9px'}}>
              {fmtHrs(allH)} · {cEntries.length} shift{cEntries.length!==1?'s':''}{when}{tiles.length>1&&<> · all shifts {fmtGBP(allG)} · {fmtGBP(allN)} net</>}
            </div>
            {notes.map(t=><div key={t} style={{fontSize:'10.5px',fontWeight:600,color:'var(--quiet)',marginTop:'3px'}}>{t}</div>)}
          </div>
          <div ref={listRef} style={{display:'grid',gridTemplateColumns:isWide?'repeat(auto-fill,minmax(300px,1fr))':'minmax(0,1fr)',gap:isWide?'12px':'10px',alignItems:'start',marginTop:'10px'}}>
            {list.map(e=>shiftLine(e,{p:cPeriod},true))}
          </div>
        </>);
      })()}
      </>
      ) : (
      <>
      {/* ══════════════════ CALENDAR VIEW (Overtime Visualiser) ══════════════════ */}
      {(()=>{
        const cIdx = calPeriodIdx===null ? currPeriodIdx : calPeriodIdx;
        const cPeriod = PAY_PERIODS[cIdx];
        const cEntries = fyEntries.filter(e=>e.date>=cPeriod.start&&e.date<=cPeriod.end);
        const weeks = buildCalendarWeeks(cPeriod);

        // period-level totals for the breakdown boxes (mirrors List View)
        const pb = totals.periodBreakdown[cIdx];
        // Hours-worked stats stay period-local (see List View comment
        // for the reasoning), split into submitted and not submitted by
        // hrsSplit. OT Pay / PA box data below iterates
        // every entry in the year and groups by submission-period
        // attribution instead, carrying each shift's original worked
        // date.
        let pToilWorked=0, pToilBanked=0, pToilWaiting=0;
        cEntries.forEach(e=>{
          const c = calcEntry(e);
          pToilWorked+=c.toilH; pToilBanked+=c.toilBanked;
          if(!isOtSubmitted(e)&&e.date<=todayStr) pToilWaiting+=c.toilBanked;
        });
        let ppa1=0, ppa2=0, ppa3=0;
        const pTierHours = { t133:0, t150:0, t200:0 };
        const pTierDates = { t133:[], t150:[], t200:[] };
        const pTierGross = { t133:0, t150:0, t200:0 };
        const pPaDates = { PA1:[], PA2:[], PA3:[] };
        const pPaGross = { PA1:0, PA2:0, PA3:0 };
        fyEntries.forEach(e=>{
          const c = calcEntry(e);
          const otCounted = isOtSubmitted(e) && periodIdxForDate(effectiveOtDate(e))===cIdx;
          const paCounted = isPaSubmitted(e) && periodIdxForDate(paPayDate(e))===cIdx;
          const isCross = periodIdxForDate(e.date)!==cIdx;
          if (otCounted) {
            if (c.payH1>0) { pTierHours.t133+=c.payH1; pTierDates.t133.push({d:fmtD(e.date),counted:true,cross:isCross}); pTierGross.t133+=c.ot1; }
            if (c.payH2>0) { pTierHours.t150+=c.payH2; pTierDates.t150.push({d:fmtD(e.date),counted:true,cross:isCross}); pTierGross.t150+=c.ot2; }
            if (c.payH3>0) { pTierHours.t200+=c.payH3; pTierDates.t200.push({d:fmtD(e.date),counted:true,cross:isCross}); pTierGross.t200+=c.ot3; }
          }
          if (paCounted) {
            if(e.paRate==='PA1'){ppa1++; pPaDates.PA1.push({d:fmtD(e.date),counted:true,cross:false}); pPaGross.PA1+=c.pa;}
            else if(e.paRate==='PA2'){ppa2++; pPaDates.PA2.push({d:fmtD(e.date),counted:true,cross:false}); pPaGross.PA2+=c.pa;}
            else if(e.paRate==='PA3'){ppa3++; pPaDates.PA3.push({d:fmtD(e.date),counted:true,cross:false}); pPaGross.PA3+=c.pa;}
          }
        });

        const dayInfo = (date) => {
          if (!date) return null;
          const ds = localDateStr(date);
          const dEntries = cEntries.filter(e=>e.date===ds);
          let h1=0,h2=0,h3=0;
          dEntries.forEach(e=>{ const c=calcEntry(e); h1+=c.h1; h2+=c.h2; h3+=c.h3; });
          const totalHrs = h1+h2+h3;
          const hasPA = dEntries.some(e=>e.paRate&&e.paRate!=='None');
          const hasToil = dEntries.some(e=>e.otRateTier&&(parseFloat(e.toilHours)||0)>0);
          // Hours text is colored by rate tier — blue 1.33x, green 1.5x,
          // red 2.0x — independent of the cell's own background/border,
          // which reflects CARMS submission status instead. Mixed-rate
          // days (more than one tier worked) fall back to the default.
          const ratesUsed = [h1>0, h2>0, h3>0].filter(Boolean).length;
          const rateColor = ratesUsed===1 ? (h1>0?'var(--ink)':h2>0?'#059669':'#dc2626') : 'var(--ink)';
          // A day only reads as "fully submitted" once every entry on
          // it has both parts settled — overtime, and PA if there is
          // any. One outstanding piece keeps the whole day flagged,
          // same as a day with nothing submitted at all. An entry with
          // zero claimable OT hours (actual shift matched the roster —
          // logged purely for the record, not as an overtime claim)
          // has nothing to submit on the OT side, so it never keeps a
          // day flagged as outstanding on that account alone.
          const isFullySubmitted = dEntries.length>0 && dEntries.every(e => {
            const c = calcEntry(e);
            const entryHasOT = c.h1+c.h2+c.h3 > 0;
            return (!entryHasOT || isOtSubmitted(e)) && (!e.paRate || e.paRate==='None' || isPaSubmitted(e));
          });
          // A day where the only thing logged is a record-keeping entry
          // — no overtime hours, no PA — has nothing to claim at all,
          // so it shouldn't read as red (outstanding) or green
          // (submitted); neither applies when there was never anything
          // to submit in the first place.
          const isRecordOnly = dEntries.length>0 && totalHrs===0 && !hasPA;
          // A shift still to come can't be claimed yet, so it gets its own
          // "planned" look rather than the red of something overdue.
          const isPlanned = dEntries.length>0 && !isFullySubmitted && !isRecordOnly && ds>todayStr;
          // Cross-period detection is independent of whether the
          // *other* part of the day is submitted — OT/TOIL goes
          // through CARMS and PA goes through PSOP on separate
          // timelines, so it's normal for one side to already be
          // submitted and counted in a different period while the
          // other is still outstanding. This drives the asterisk
          // marker only — the cell's background/border always just
          // reflects plain submitted/outstanding status, same as
          // every other day, so there's a single consistent signal
          // for "is this done" and a single separate one for "did
          // part of it move periods" rather than the two overlapping.
          const crossInfo = dEntries.length===1 ? crossPeriodInfo(dEntries[0]) : null;
          return { ds, dEntries, totalHrs, hasPA, hasToil, hasOT: dEntries.length>0, isFullySubmitted, isRecordOnly, isPlanned, crossInfo, rateColor, periodIdx: cIdx };
        };

        // ── Pay periods view (trial) ─────────────────────────────────────
        // One pay period at a time, said in plain words: which payday, and
        // which shifts it covers. Money splits three ways (to submit,
        // submitted, planned); the calendar marks each day with its hours in
        // one of three colours; the month change is a single line across the
        // grid; and the period's shifts are listed beside the calendar on a
        // computer and under it on a phone.
        {
          const sw = submitWindow(cPeriod.end);
          const ts = totals.toSubmit?.[cIdx] || {gross:0,net:0,n:0};
          const ex = totals.expected?.[cIdx] || {gross:0,net:0,n:0};
          const isNow = cIdx===currPeriodIdx;
          const list = [...[...cEntries].sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0), ...lateInto(cPeriod)];
          const goAwaits = () => { setTab('carms'); setPulsePeriodIdx(cIdx); };
          // Hours for the period, split by claim status.
          const hs = hrsSplit(cEntries);
          const hrsLine = [hs.sub+hs.pend+hs.plan>0&&`${fmtHrs(hs.sub+hs.pend+hs.plan)} logged`, hs.pend>0&&`${fmtHrs(hs.pend)} to submit`, hs.sub>0&&`${fmtHrs(hs.sub)} submitted`, hs.plan>0&&`${fmtHrs(hs.plan)} planned`].filter(Boolean);
          // A payday's money can include claims for shifts listed under
          // another pay period, and a shift here can be paid in a later one:
          // say so, so the Submitted figure still tallies.
          const shownIds = new Set(list.map(e=>e.id));
          const inPb = new Set(pb.parts.map(x=>`${x.entry.id}:${x.kind}`));
          const carriedIn = pb.parts.filter(x=>x.kind==='ot'&&!shownIds.has(x.entry.id)&&!x.entry.toilExpiry).reduce((a,x)=>a+x.amount,0);
          const paCarriedIn = pb.parts.filter(x=>x.kind==='pa'&&!shownIds.has(x.entry.id)).reduce((a,x)=>a+x.amount,0);
          const toilPaid = pb.parts.filter(x=>x.entry.toilExpiry).reduce((a,x)=>a+x.amount,0);
          const paidElsewhere = cEntries.reduce((a,e)=>{ if (e.date>todayStr) return a; const c=calcEntry(e);
            return a + (c.h1+c.h2+c.h3>0&&c.ot>0&&isOtSubmitted(e)&&!inPb.has(`${e.id}:ot`)?c.ot:0); },0);
          const paElsewhere = cEntries.reduce((a,e)=>{ if (e.date>todayStr) return a; const c=calcEntry(e);
            return a + (c.pa>0&&isPaSubmitted(e)&&!inPb.has(`${e.id}:pa`)?c.pa:0); },0);
          const notes = [toilPaid>0.005&&`Submitted includes ${fmtGBP(toilPaid)} of expired TOIL, paid as overtime (see TOIL).`, carriedIn>0.005&&`Submitted includes ${fmtGBP(carriedIn)} of overtime claimed this payday for shifts from an earlier pay period.`, paCarriedIn>0.005&&`Submitted includes ${fmtGBP(paCarriedIn)} of PA for shifts listed under other pay periods. PA is paid the month after it goes in.`, paidElsewhere>0.005&&`${fmtGBP(paidElsewhere)} of overtime here was submitted late, so it's paid in a later payday.`, paElsewhere>0.005&&`${fmtGBP(paElsewhere)} of PA for shifts here is paid on another payday.`].filter(Boolean);
          const arrowBtn = (dir) => {
            const dis = dir<0 ? cIdx===0 : cIdx===11;
            return <button type="button" disabled={dis} aria-label={dir<0?'Previous pay period':'Next pay period'} onClick={()=>setCalPeriodIdx(i=>{ const cur=i===null?currPeriodIdx:i; return Math.min(11,Math.max(0,cur+dir)); })}
              style={{width:'40px',height:'40px',flexShrink:0,borderRadius:'11px',border:'1px solid var(--border)',background:'var(--surface)',display:'flex',alignItems:'center',justifyContent:'center',cursor:dis?'default':'pointer',opacity:dis?0.35:1}}>
              <Ico n={dir<0?'cL':'cR'} s={16} c="var(--muted)" w={2.5}/>
            </button>;
          };
          const tile = (k, g, n, bg, kc, gc, onClick) => {
            const inner = (<>
              <span style={{display:'block',fontSize:'11px',fontWeight:800,color:kc}}>{k}{onClick?' ›':''}</span>
              <span style={{display:'block',fontFamily:MONO,fontSize:isWide?'20px':'17px',fontWeight:700,color:gc,marginTop:'2px',whiteSpace:'nowrap'}}>{fmtGBP(g)}</span>
              <span style={{display:'block',fontFamily:MONO,fontSize:'11px',fontWeight:700,color:kc,opacity:0.85,marginTop:'1px',whiteSpace:'nowrap'}}>{fmtGBP(n)} net</span>
            </>);
            const box = {display:'block',minWidth:0,background:bg,borderRadius:'12px',padding:'9px 11px',textAlign:'left',border:'none',fontFamily:'inherit'};
            return onClick ? <button key={k} type="button" className="tap-row" onClick={onClick} style={{...box,cursor:'pointer'}}>{inner}</button> : <div key={k} style={box}>{inner}</div>;
          };
          const tiles = [
            tile('To submit', ts.gross, ts.net, 'var(--tint-red)', 'var(--text-red-deep)', 'var(--text-red-deep)', ts.n>0?goAwaits:null),
            tile('Submitted', pb.combinedGross, pb.combinedNet, 'var(--tint-green)', 'var(--text-green-deep)', 'var(--text-navy)', null),
            ...(ex.n>0 ? [tile('Planned', ex.gross, ex.net, 'var(--exp-tint)', 'var(--exp-ink)', 'var(--exp-ink)', null)] : []),
          ];
          // Two deadlines: overtime by the end of the pay period, PA by the
          // end of the calendar month (paid on the next month's payday).
          const pastShifts = cEntries.filter(e=>e.date<=todayStr);
          const otTodoN = pastShifts.filter(e=>{ const c=calcEntry(e); return c.h1+c.h2+c.h3>0&&c.ot>0&&!isOtSubmitted(e); }).length;
          const paTodoN = pastShifts.filter(e=>{ const c=calcEntry(e); return c.pa>0&&!isPaSubmitted(e); }).length;
          const paNowMonth = paPayMonthFor(todayStr), paBy = paWindowFor(paNowMonth).end;
          const dueBar = (n, what, when, bg, col, onClick) => (
            <button type="button" className="tap-row" onClick={onClick} style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:'4px 10px',width:'100%',background:bg,border:'none',borderRadius:'12px',padding:'10px 12px',fontFamily:'inherit',cursor:'pointer',color:col,fontSize:'13px',fontWeight:800,textAlign:'left'}}>
              <span>{what} · {n} to submit</span>
              <span>{when} ›</span>
            </button>
          );
          const due = (otTodoN>0||paTodoN>0) && (
            <div style={{display:'flex',flexDirection:'column',gap:'6px'}}>
              {otTodoN>0&&dueBar(otTodoN, 'Overtime', cPeriod.end>=todayStr ? `by ${sw?.byShort} for this payday` : `submit now, paid in ${submitWindow(todayStr)?.month||'a later month'}`, 'var(--tint-red)', 'var(--text-red-deep)', ()=>{ setCarmsFilter?.('ot'); goAwaits(); })}
              {paTodoN>0&&dueBar(paTodoN, 'PA', `by ${fmtD(paBy).replace(/\s\d{4}$/,'')} for ${payLabel(paNowMonth)}`, 'var(--tint-amber)', 'var(--text-amber-deep)', ()=>{ setCarmsFilter?.('pa'); goAwaits(); })}
            </div>
          );
          const header = (
            <div style={{...S.card,padding:isWide?'14px 16px':'12px'}}>
              <div style={{display:'flex',alignItems:'center',gap:'10px'}}>
                {arrowBtn(-1)}
                <div style={{flex:1,minWidth:0,textAlign:'center'}}>
                  <div style={{display:'flex',alignItems:'center',justifyContent:'center',gap:'7px'}}>
                    <span style={{fontWeight:900,fontSize:isWide?'22px':'20px',letterSpacing:'-0.3px',color:'var(--ink)'}}>{payLabel(cPeriod.month)}</span>
                    {isNow&&nowTag}
                  </div>
                  <div style={{fontSize:'12.5px',fontWeight:700,color:'var(--quiet)',marginTop:'2px'}}>Paid {sw?.paidOn} · for shifts {fmtD(cPeriod.start)} – {fmtD(cPeriod.end)}</div>
                  {hrsLine.length>0&&<div style={{fontSize:'12.5px',fontWeight:800,color:'var(--muted)',marginTop:'3px',display:'flex',flexWrap:'wrap',justifyContent:'center',columnGap:'4px'}}>{hrsLine.map((t,i)=><span key={t} style={{whiteSpace:'nowrap',color:t.includes('to submit')?'var(--text-red-deep)':t.includes('submitted')?'var(--text-green-deep)':t.includes('planned')?'var(--exp-ink)':'var(--muted)'}}>{i>0?'· ':''}{t}</span>)}</div>}
                </div>
                {arrowBtn(1)}
              </div>
              <div style={{display:'grid',gridTemplateColumns:isWide&&due?'minmax(0,1.4fr) minmax(0,1fr)':'minmax(0,1fr)',gap:'10px',marginTop:'12px',alignItems:'center'}}>
                <div style={{display:'grid',gridTemplateColumns:`repeat(${tiles.length},minmax(0,1fr))`,gap:'8px'}}>{tiles}</div>
                {due}
              </div>
              {notes.length>0&&<div style={{marginTop:'10px',display:'flex',flexDirection:'column',gap:'3px'}}>{notes.map(t=><div key={t} style={{fontSize:'12px',fontWeight:600,color:'var(--muted)',lineHeight:1.4}}>{t}</div>)}</div>}
            </div>
          );
          // Status of a day, in one of three colours (grey for a record-only
          // day): planned, still to submit, or all submitted.
          const dayLook = info => !info.hasOT ? null
            : info.isRecordOnly ? {bg:'var(--chip-bg)',fg:'var(--muted)',bd:'1px solid var(--border)'}
            : info.isPlanned ? {bg:'var(--exp-tint)',fg:'var(--exp-ink)',bd:'1px dashed color-mix(in srgb, var(--exp) 60%, transparent)'}
            : info.isFullySubmitted ? {bg:'var(--tint-green)',fg:'var(--text-green-deep)',bd:'1px solid color-mix(in srgb, #059669 40%, transparent)'}
            : {bg:'var(--tint-red)',fg:'var(--text-red-deep)',bd:'1px solid color-mix(in srgb, #dc2626 40%, transparent)'};
          const monthName = d => d.toLocaleDateString('en-GB',{month:'long'});
          const firstDate = weeks[0].find(Boolean);
          const cal = (
            <div ref={calCardRef}
              onTouchStart={isWide?undefined:(e=>{ calSwipeStartX.current=e.touches[0].clientX; calSwipeStartYRef.current=e.touches[0].clientY; calSwipeAxisRef.current=null; if(weeksGridRef.current) weeksGridRef.current.style.transition='none'; })}
              onTouchEnd={isWide?undefined:(e=>{
                if (calSwipeStartX.current===null) return;
                const dx = e.changedTouches[0].clientX - calSwipeStartX.current; const wasX = calSwipeAxisRef.current==='x';
                calSwipeStartX.current=null; calSwipeAxisRef.current=null;
                if (weeksGridRef.current) { weeksGridRef.current.style.transition='transform 0.28s cubic-bezier(.32,.72,0,1)'; weeksGridRef.current.style.transform='translateX(0px)'; }
                if (!wasX || Math.abs(dx)<50) return;
                setCalPeriodIdx(i=>{ const cur=i===null?currPeriodIdx:i; return dx>0?Math.max(0,cur-1):Math.min(11,cur+1); });
              })}
              style={{...S.card,overflow:'hidden',padding:isWide?'14px':'12px'}}>
              <div style={{fontSize:'13px',fontWeight:900,color:'var(--ink)',margin:'0 2px 8px'}}>{(()=>{ const last=weeks.flat().filter(Boolean).pop(); return firstDate&&last&&monthName(firstDate)!==monthName(last)?`${monthName(firstDate)} – ${monthName(last)}`:firstDate&&monthName(firstDate); })()}</div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:'4px',marginBottom:'5px'}}>
                {['Mo','Tu','We','Th','Fr','Sa','Su'].map(d=><div key={d} style={{textAlign:'center',fontSize:'11.5px',fontWeight:800,color:'var(--quiet)'}}>{d}</div>)}
              </div>
              <div ref={weeksGridRef} style={{display:'flex',flexDirection:'column',gap:'4px'}}>
                {weeks.map((week,wi)=>{
                  const first = null;
                  return (
                    <div key={`${cIdx}-${wi}`}>
                      {first&&wi>0&&<div style={{fontSize:'12px',fontWeight:900,color:BRASS,borderTop:`1.5px solid ${BRASS}`,padding:'5px 2px 4px',marginTop:'2px'}}>{monthName(first)}</div>}
                      <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:'4px'}}>
                        {week.map((date,di)=>{
                          if (!date) return <div key={`e${di}`}/>;
                          const info = dayInfo(date), look = dayLook(info), isToday = info.ds===todayStr;
                          const label = info.totalHrs>0 ? fmtHrs(info.totalHrs) : info.hasPA ? 'PA' : info.hasToil ? 'TOIL' : info.hasOT ? '•' : '';
                          // Overtime and PA are claimed separately (CARMS / PSOP), so
                          // each gets its own line and its own status colour.
                          const fut = info.ds>todayStr;
                          const otEs = info.dEntries.filter(e=>{ const c=calcEntry(e); return c.h1+c.h2+c.h3>0; });
                          const paEs = info.dEntries.filter(e=>e.paRate&&e.paRate!=='None');
                          const paRates = [...new Set(paEs.map(e=>e.paRate))];
                          const stOf = (es,done) => fut ? 'plan' : es.every(done) ? 'done' : 'todo';
                          const lines = [
                            otEs.length>0 && {k:'ot', txt:(paEs.length>0 ? `${+info.totalHrs.toFixed(2)}h` : fmtHrs(info.totalHrs)), st:stOf(otEs,isOtSubmitted), what:'overtime'},
                            paEs.length>0 && {k:'pa', txt:paRates.length===1?paRates[0]:'PA', st:stOf(paEs,isPaSubmitted), what:paRates.join(' and ')},
                          ].filter(Boolean);
                          const stFg = st => st==='done'?'var(--text-green-deep)':st==='todo'?'var(--text-red-deep)':'var(--exp-ink)';
                          const stWord = st => st==='done'?'submitted':st==='todo'?'to submit':'planned';
                          const ariaBits = lines.length ? lines.map(l=>`${l.k==='ot'?l.txt+' ':''}${l.what} ${stWord(l.st)}`).join(', ') : label;
                          return (
                            <button key={info.ds} type="button" aria-label={`${date.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'})}${ariaBits?`, ${ariaBits}`:''}`}
                              onClick={()=>{ if (info.hasOT) setSelectedCalDay(info); else setConfirmCreateDay(info.ds); }}
                              style={{height:isWide?'64px':'56px',minWidth:0,width:'100%',borderRadius:'9px',border:isToday?`2px solid ${BRASS}`:look?look.bd:'1px solid var(--border-2)',background:look?look.bg:'var(--surface)',cursor:'pointer',fontFamily:'inherit',padding:'4px 5px',display:'flex',flexDirection:'column',alignItems:'flex-start',justifyContent:'space-between',textAlign:'left'}}>
                              <span style={{display:'flex',alignItems:'baseline',gap:'4px',width:'100%',lineHeight:1}}>
                                <span style={{fontSize:isWide?'8.5px':'7.5px',fontWeight:900,letterSpacing:'0.04em',textTransform:'uppercase',color:date.getMonth()%2===0?'#2563eb':'#0d9488'}}>{date.toLocaleDateString('en-GB',{month:'short'})}</span>
                                <span style={{marginLeft:'auto',fontSize:'12.5px',fontWeight:800,color:isToday?BRASS:look?look.fg:'var(--muted)'}}>{date.getDate()}</span>
                              </span>
                              {look&&(lines.length===2
                                ? <span style={{display:'flex',flexDirection:'column',gap:'1px',lineHeight:1.05,maxWidth:'100%'}}>
                                    {lines.map(l=><span key={l.k} style={{fontSize:isWide?'12.5px':'10px',fontWeight:900,color:stFg(l.st),overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{l.st==='done'?'✓ ':''}{l.txt}</span>)}
                                  </span>
                                : <span style={{fontSize:isWide?'13px':'11.5px',fontWeight:900,color:look.fg,maxWidth:'100%',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{lines.length===1&&lines[0].k==='pa'?lines[0].txt:label}</span>)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div style={{display:'flex',flexWrap:'wrap',gap:'6px 14px',marginTop:'12px',fontSize:'12px',fontWeight:700,color:'var(--muted)'}}>
                {[['To submit','var(--tint-red)','none'],['Submitted','var(--tint-green)','none'],['Planned','var(--exp-tint)','1px dashed var(--exp)']].map(([l,bg,bd])=>(
                  <span key={l} style={{display:'inline-flex',alignItems:'center',gap:'6px'}}><i style={{width:'12px',height:'12px',borderRadius:'4px',background:bg,border:bd==='none'?`1px solid color-mix(in srgb, ${l==='To submit'?'#dc2626':'#059669'} 45%, transparent)`:bd}}/>{l}</span>
                ))}
                <span style={{display:'inline-flex',alignItems:'center',gap:'4px'}}><b style={{color:'var(--text-green-deep)'}}>✓</b>part submitted</span>
                <span style={{marginLeft:'auto',color:'var(--quiet)'}}>{isWide?'Click':'Tap'} a day to open or log it</span>
              </div>
            </div>
          );
          const shifts = (
            <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
              {list.length===0
                ? <div style={{...S.card,textAlign:'center',padding:'22px 14px'}}>
                    <div style={{fontSize:'14px',fontWeight:800,color:'var(--ink)'}}>No shifts in this pay period yet</div>
                    <div style={{fontSize:'12px',fontWeight:600,color:'var(--quiet)',marginTop:'3px'}}>Shifts you work between {fmtD(cPeriod.start)} and {fmtD(cPeriod.end)} are paid on {sw?.paidOn}.</div>
                  </div>
                : list.map(e=>shiftLine(e,{p:cPeriod},true))}
            </div>
          );
          const g = carmsOutstanding.groups.find(g=>g.periodIdx===cIdx);
          const breakdownRows = periodBreakdownRows({pb, tierHours:pTierHours, tierGross:pTierGross, tierDates:pTierDates, paCount:{PA1:ppa1,PA2:ppa2,PA3:ppa3}, paGross:pPaGross, paDates:pPaDates, toilWorked:pToilWorked, toilBanked:pToilBanked, toilWaiting:pToilWaiting, carmsGroup:g, periodIdx:cIdx});
          // On a computer the breakdown sits open under the calendar, beside
          // the shift cards; a phone keeps it folded under the shifts.
          const breakdown = isWide ? (
            <div style={{...S.card,padding:'14px 16px'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:'10px',marginBottom:'6px'}}>
                <span style={{fontSize:'14px',fontWeight:900,color:'var(--ink)'}}>Pay breakdown</span>
                <span style={{fontSize:'12px',fontWeight:700,color:'var(--quiet)'}}>What makes up {payLabel(cPeriod.month)}</span>
              </div>
              {breakdownRows}
            </div>
          ) : (
            <details style={{...S.card,padding:'0'}}>
              <summary style={{cursor:'pointer',padding:'13px 16px',fontSize:'14px',fontWeight:800,color:'var(--ink)'}}>Pay breakdown · {payLabel(cPeriod.month)}</summary>
              <div style={{padding:'0 16px 14px'}}>{breakdownRows}</div>
            </details>
          );
          return (
            <div style={{display:'flex',flexDirection:'column',gap:'12px'}}>
              {header}
              {isWide && tight
                ? <>{cal}<div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:'12px',alignItems:'start'}}>{shifts}{breakdown}</div></>
                : isWide
                ? <div style={{display:'grid',gridTemplateColumns:'minmax(0,1.25fr) minmax(0,1fr)',gap:'12px',alignItems:'start'}}>
                    <div style={{display:'flex',flexDirection:'column',gap:'12px',minWidth:0}}>{cal}{breakdown}</div>
                    {shifts}
                  </div>
                : <>{cal}{shifts}{breakdown}</>}
              {renderFYTotalsCard()}
            </div>
          );
        }
        return (
          <>
            {/* period navigator */}
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:'14px'}}>
              <button onClick={()=>setCalPeriodIdx(i=>Math.max(0,(i===null?currPeriodIdx:i)-1))} disabled={cIdx===0} aria-label="Previous pay month" style={{background:'var(--surface)',border:'1px solid var(--border)',borderRadius:'10px',padding:'9px 14px',cursor:cIdx===0?'default':'pointer',opacity:cIdx===0?0.3:1}}><Ico n="cL" s={18} c={BRASS}/></button>
              <div style={{textAlign:'center'}}>
                {cIdx===currPeriodIdx&&(
                  <div style={{display:'flex',justifyContent:'center',marginBottom:'4px'}}>{nowTag}</div>
                )}
                <div style={{fontWeight:900,fontSize:'22px',color:cIdx===currPeriodIdx?BRASS:'var(--ink)'}}>{payLabel(cPeriod.month)}</div>
                <div style={{fontFamily:MONO,fontSize:'12.5px',fontWeight:600,color:'var(--quiet)'}}>Shifts {fmtD(cPeriod.start)} – {fmtD(cPeriod.end)}</div>
                {/* On a computer the shift count and hours are left to the calendar
                    and the totals card below, which already show them. */}
                {!isWide&&cEntries.length===0&&(cIdx===currPeriodIdx&&carmsOutstanding.totalClaims>0&&!carmsOutstanding.groups.some(g=>g.periodIdx===cIdx)
                  ? <div style={{fontSize:'12px',fontWeight:800,color:'var(--text-red-deep)',marginTop:'3px'}}>{carmsOutstanding.totalClaims} claim{carmsOutstanding.totalClaims!==1?'s':''} from earlier shifts to submit</div>
                  : <div style={{fontSize:'12px',fontWeight:700,color:'var(--quiet)',marginTop:'3px'}}>No overtime or PA yet</div>)}
                {!isWide&&cEntries.length>0&&(<>
                  <div style={{fontSize:'12px',fontWeight:700,color:'var(--muted)',marginTop:'3px'}}>{cEntries.length} shift{cEntries.length!==1?'s':''}</div>
                  <div style={{fontSize:'12px',fontWeight:700,marginTop:'1px',display:'flex',flexWrap:'wrap',justifyContent:'center',columnGap:'6px'}}><span style={{color:GRN,whiteSpace:'nowrap'}}>{fmtHrs(hrsSplit(cEntries).sub)} submitted</span><span style={{color:hrsSplit(cEntries).pend>0?RED:'var(--quiet)',whiteSpace:'nowrap'}}>{fmtHrs(hrsSplit(cEntries).pend)} not submitted</span></div>
                </>)}
              </div>
              <button onClick={()=>setCalPeriodIdx(i=>Math.min(11,(i===null?currPeriodIdx:i)+1))} disabled={cIdx===11} aria-label="Next pay month" style={{background:'var(--surface)',border:'1px solid var(--border)',borderRadius:'10px',padding:'9px 14px',cursor:cIdx===11?'default':'pointer',opacity:cIdx===11?0.3:1}}><Ico n="cR" s={18} c={BRASS}/></button>
            </div>


            <div className="hint-pulse" style={{fontSize:'14px',color:'var(--quiet)',textAlign:'center',fontWeight:600,margin:'10px 0'}}>{isWide?'Click':'Tap'} a day to see its shifts or log one</div>

            {/* A computer shows the calendar and the month's breakdown side by
                side; a phone stacks them. */}
            <div className={isWide?'split-cal':undefined}>
            {/* calendar grid */}
            <div
              ref={calCardRef}
              onTouchStart={isWide?undefined:(e=>{
                calSwipeStartX.current = e.touches[0].clientX;
                calSwipeStartYRef.current = e.touches[0].clientY;
                calSwipeAxisRef.current = null;
                if (weeksGridRef.current) weeksGridRef.current.style.transition = 'none';
              })}
              onTouchEnd={isWide?undefined:(e=>{
                if (calSwipeStartX.current===null) return;
                const dx = e.changedTouches[0].clientX - calSwipeStartX.current;
                const wasHorizontal = calSwipeAxisRef.current==='x';
                calSwipeStartX.current = null;
                calSwipeAxisRef.current = null;
                if (weeksGridRef.current) {
                  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                  weeksGridRef.current.style.transition = reduced ? 'none' : 'transform 0.28s cubic-bezier(.32,.72,0,1)';
                  weeksGridRef.current.style.transform = 'translateX(0px)';
                }
                if (!wasHorizontal || Math.abs(dx) < 50) return; // a vertical scroll, or too small to count as an intentional swipe
                if (dx > 0) setCalPeriodIdx(i=>Math.max(0,(i===null?currPeriodIdx:i)-1));
                else setCalPeriodIdx(i=>Math.min(11,(i===null?currPeriodIdx:i)+1));
              })}
              style={{...S.card,overflow:'hidden'}}>
              {/* minmax(0,1fr) is essential — plain '1fr' lets long cell text (e.g. "5h@1.33x")
                  force columns wider than their share, which pushed the grid past the screen edge */}
              <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:'3px',marginBottom:'8px'}}>
                {['Mo','Tu','We','Th','Fr','Sa','Su'].map(d=>(
                  <div key={d} style={{textAlign:'center',fontSize:'13px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',minWidth:0,overflow:'hidden'}}>{d}</div>
                ))}
              </div>
              <div ref={weeksGridRef} style={{display:'flex',flexDirection:'column',gap:'3px'}}>
                {weeks.map((week,wi)=>(
                  <div key={`${cIdx}-${wi}`} style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:'3px'}}>
                    {week.map((date,di)=>{
                      if (!date) return <div key={`${cIdx}-${wi}-${di}-empty`} style={{minWidth:0}}/>;
                      const info = dayInfo(date);
                      const isToday = info.ds===todayStr;
                      return (
                        <button key={info.ds} onClick={()=>{
                            if (info.hasOT) { setSelectedCalDay(info); }
                            else { setConfirmCreateDay(info.ds); }
                          }}
                          style={{
                            ...(isWide ? {height:'76px'} : {aspectRatio:'1', minHeight:'46px'}),
                            display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center',
                            borderRadius:'10px', border: isToday?`2px solid ${BRASS}`:info.isPlanned?'1.5px dashed color-mix(in srgb, #2563eb 45%, transparent)':'1px solid var(--border-2)',
                            background: info.isRecordOnly?'var(--border)':info.isPlanned?'var(--tint-blue)':info.hasOT ? (info.isFullySubmitted?'var(--tint-green)':'var(--tint-red)') : 'transparent',
                            cursor:'pointer', padding:'2px 1px', fontFamily:'inherit', position:'relative',
                            minWidth:0, width:'100%', overflow:'hidden', boxSizing:'border-box', gap:'2px',
                          }}>
                          <span style={{position:'absolute',top:'1px',left:'3px',fontSize:isWide?'8px':'7px',fontWeight:900,color:date.getMonth()%2===0?'#2563eb':'#0d9488',textTransform:'uppercase',letterSpacing:'0.3px',lineHeight:1}}>{date.toLocaleDateString('en-GB',{month:'short'})}</span>
                          {/* Cross-period marker — the sole signal for "part of this day
                              counted in a different period", independent of the cell's normal
                              submitted/outstanding colouring. A small rounded sparkle inset
                              into the top-right corner (mirroring the month tag's top-left
                              spot) so it never competes with the PA/TOIL dots below. Drawn
                              with rounded stroke caps rather than a font glyph so it renders
                              identically on every device. */}
                          {info.crossInfo&&(
                            <svg style={{position:'absolute',top:isWide?'3px':'2px',right:isWide?'3px':'2px'}} width={isWide?12:10} height={isWide?12:10} viewBox="0 0 24 24" fill="none">
                              <g stroke="#4338ca" strokeWidth="3.2" strokeLinecap="round">
                                <line x1="12" y1="3" x2="12" y2="21"/>
                                <line x1="4.5" y1="7.5" x2="19.5" y2="16.5"/>
                                <line x1="19.5" y1="7.5" x2="4.5" y2="16.5"/>
                              </g>
                            </svg>
                          )}
                          <span style={{fontSize:isWide?'16px':'13px',fontWeight:info.hasOT?900:600,color:info.isRecordOnly?'var(--muted)':info.isPlanned?'var(--text-blue-deep)':info.hasOT?(info.isFullySubmitted?'#15803d':'var(--text-red-deep)'):'var(--quiet)',lineHeight:1}}>{date.getDate()}</span>
                          {info.totalHrs>0&&(
                            <span style={{fontSize:isWide?'10.5px':'9px',fontWeight:900,color:info.rateColor,lineHeight:1,maxWidth:'100%',overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}}>{isWide ? fmtHrs(info.totalHrs) : fmtHrs(info.totalHrs).replace(/h (\d+)m$/,'h$1')}</span>
                          )}
                          {(info.hasPA||info.hasToil)&&(
                            <div style={{display:'flex',alignItems:'center',gap:'3px',flexShrink:0}}>
                              {info.hasPA&&<div style={{width:'4px',height:'4px',borderRadius:'50%',background:'#f59e0b',flexShrink:0}}/>}
                              {info.hasToil&&<div style={{width:'4px',height:'4px',borderRadius:'50%',background:'#7c3aed',flexShrink:0}}/>}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>

              {/* legend — desktop: one horizontal wrapped row instead
                   of the two-column stacked layout, so it no longer
                   needs the manual flex-align matching between
                   columns; mobile keeps the original two-column
                   layout unchanged. ── */}
              {isWide ? (
                <div style={{display:'flex',flexDirection:'column',gap:'10px',marginTop:'16px',paddingTop:'16px',borderTop:'1px solid var(--border-2)'}}>
                  <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'center',gap:'18px'}}>
                    <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'12px',height:'12px',borderRadius:'4px',background:'var(--tint-red)',border:'1.5px solid color-mix(in srgb, #dc2626 45%, transparent)'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>Not submitted</span></div>
                    <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'12px',height:'12px',borderRadius:'4px',background:'var(--tint-green)',border:'1.5px solid color-mix(in srgb, #059669 45%, transparent)'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>Submitted</span></div>
                    <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'12px',height:'12px',borderRadius:'4px',background:'var(--tint-blue)',border:'1.5px dashed color-mix(in srgb, #2563eb 55%, transparent)'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>Planned</span></div>
                    <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'12px',height:'12px',borderRadius:'4px',background:'var(--border)',border:'1.5px solid color-mix(in srgb, #64748b 35%, transparent)'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>Record only</span></div>
                    <div style={{display:'flex',alignItems:'center',gap:'6px'}}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none"><g stroke="#4338ca" strokeWidth="3.2" strokeLinecap="round"><line x1="12" y1="3" x2="12" y2="21"/><line x1="4.5" y1="7.5" x2="19.5" y2="16.5"/><line x1="19.5" y1="7.5" x2="4.5" y2="16.5"/></g></svg>
                      <span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>Paid in another pay month</span>
                    </div>
                  </div>
                  <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:'18px'}}>
                    <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'18px'}}>
                      <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'8px',height:'8px',borderRadius:'50%',background:'#f59e0b'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>PA</span></div>
                      <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'8px',height:'8px',borderRadius:'50%',background:'#7c3aed'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>TOIL</span></div>
                    </div>
                    <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:'18px'}}>
                      <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'12px',height:'12px',borderRadius:'4px',background:'var(--ink)'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>1.33×</span></div>
                      <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'12px',height:'12px',borderRadius:'4px',background:'#059669'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>1.5×</span></div>
                      <div style={{display:'flex',alignItems:'center',gap:'6px'}}><div style={{width:'12px',height:'12px',borderRadius:'4px',background:'#dc2626'}}/><span style={{fontSize:'12.5px',fontWeight:700,color:'var(--muted)'}}>2×</span></div>
                    </div>
                  </div>
                </div>
              ) : (
              <div style={{marginTop:'12px',paddingTop:'12px',borderTop:'1px solid var(--border-2)'}}>
                <button onClick={()=>setCalLegendExpanded(v=>!v)} style={{width:'100%',background:'none',border:'none',padding:0,display:'flex',alignItems:'center',justifyContent:'center',gap:'5px',fontFamily:'inherit',fontSize:'12.5px',fontWeight:800,color:BRASS,cursor:'pointer'}}>
                  What do the colours mean?
                  <span style={{display:'flex',transform:calLegendExpanded?'rotate(90deg)':'rotate(0deg)',transition:'transform 0.15s'}}><Ico n="cR" s={11} c={BRASS} w={2.5}/></span>
                </button>
                {calLegendExpanded&&(
                <div className="accordion-in" style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginTop:'14px'}}>
                  <div style={{display:'flex',flexDirection:'column',alignItems:'flex-start',gap:'6px'}}>
                    <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'11px',height:'11px',borderRadius:'3px',background:'var(--tint-red)',border:'1.5px solid color-mix(in srgb, #dc2626 45%, transparent)'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>Not submitted</span></div>
                    <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'11px',height:'11px',borderRadius:'3px',background:'var(--tint-green)',border:'1.5px solid color-mix(in srgb, #059669 45%, transparent)'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>Submitted</span></div>
                    <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'11px',height:'11px',borderRadius:'3px',background:'var(--tint-blue)',border:'1.5px dashed color-mix(in srgb, #2563eb 55%, transparent)'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>Planned</span></div>
                    <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'11px',height:'11px',borderRadius:'3px',background:'var(--border)',border:'1.5px solid color-mix(in srgb, #64748b 35%, transparent)'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>Record only</span></div>
                    <div style={{display:'flex',alignItems:'center',gap:'5px'}}>
                      <div style={{width:'11px',display:'flex',justifyContent:'center',flexShrink:0}}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><g stroke="#4338ca" strokeWidth="3.2" strokeLinecap="round"><line x1="12" y1="3" x2="12" y2="21"/><line x1="4.5" y1="7.5" x2="19.5" y2="16.5"/><line x1="19.5" y1="7.5" x2="4.5" y2="16.5"/></g></svg>
                      </div>
                      <span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>Paid in another pay month</span>
                    </div>
                  </div>
                  <div style={{display:'flex',flexDirection:'column',alignItems:'flex-start',gap:'8px'}}>
                    <div style={{display:'flex',gap:'10px'}}>
                      <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'7px',height:'7px',borderRadius:'50%',background:'#f59e0b'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>PA</span></div>
                      <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'7px',height:'7px',borderRadius:'50%',background:'#7c3aed'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>TOIL</span></div>
                    </div>
                    <div style={{display:'flex',flexDirection:'column',alignItems:'flex-start',gap:'6px'}}>
                      <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'11px',height:'11px',borderRadius:'3px',background:'var(--ink)'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>1.33×</span></div>
                      <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'11px',height:'11px',borderRadius:'3px',background:'#059669'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>1.5×</span></div>
                      <div style={{display:'flex',alignItems:'center',gap:'5px'}}><div style={{width:'11px',height:'11px',borderRadius:'3px',background:'#dc2626'}}/><span style={{fontSize:'13px',fontWeight:700,color:'var(--muted)'}}>2×</span></div>
                    </div>
                  </div>
                </div>
                )}
              </div>
              )}
            </div>

            {/* One totals card for the period: gross, net and hours up top,
                then what made them up (overtime by rate, Protection Allowance), TOIL, and
                anything still to submit — each of the last two opens its
                own tab, as the separate boxes used to. */}
            {(()=>{
              const g = carmsOutstanding.groups.find(g=>g.periodIdx===cIdx);
              return (
                <div style={{...S.card,marginTop:'2px'}}>
                  <div style={{display:'grid',gridTemplateColumns:isWide?'repeat(4,minmax(0,1fr))':'repeat(2,minmax(0,1fr))',rowGap:'12px',textAlign:'center',marginBottom:'10px'}}>
                    {[['Gross',fmt(pb.combinedGross),'var(--text-navy)'],['Net',fmt(pb.combinedNet),'#059669'],['Submitted',fmtHrs(hrsSplit(cEntries).sub),GRN],['Not submitted',fmtHrs(hrsSplit(cEntries).pend),hrsSplit(cEntries).pend>0?RED:'var(--quiet)']].map(([k,v,col],n)=>(
                      <div key={k} style={{borderLeft:(isWide?n:n%2)?'1px solid var(--border-2)':'none',padding:'2px 4px'}}>
                        <div style={{fontSize:'10px',fontWeight:900,color:'var(--quiet)',textTransform:'uppercase',letterSpacing:'0.07em',whiteSpace:'nowrap'}}>{k}</div>
                        <div style={{fontFamily:MONO,fontSize:isWide?'20px':'17px',fontWeight:600,color:col,marginTop:'2px'}}>{v}</div>
                      </div>
                    ))}
                  </div>
                  {(()=>{
                    // Planned shifts in this pay month, in sky blue and never
                    // part of the real figures above: a phone gets one strip
                    // under the figures; a computer gets its own section in
                    // the breakdown listing each shift and the month's total
                    // if they're claimed on time.
                    const ex = totals.expected?.[cIdx];
                    const hasEx = !!(ex && ex.n>0);
                    const sky = {color:'var(--exp-ink)'};
                    const skyBox = {background:'var(--exp-tint)',border:'1px dashed color-mix(in srgb, var(--exp) 55%, transparent)',borderRadius:'11px'};
                    const shiftsLbl = hasEx ? `Planned · ${ex.n} shift${ex.n!==1?'s':''}` : '';
                    const strip = hasEx && !isWide && (
                      <div style={{...skyBox,padding:'9px 12px',marginBottom:'10px'}}>
                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px'}}>
                        <span><span style={{display:'block',fontSize:'9.5px',fontWeight:900,textTransform:'uppercase',letterSpacing:'0.06em',...sky}}>{shiftsLbl}</span><span style={{fontFamily:MONO,fontSize:'17px',fontWeight:600,...sky}}>{fmtHrs(ex.hrs)}</span></span>
                        <span style={{textAlign:'right',fontFamily:MONO,fontSize:'12.5px',fontWeight:700,...sky}}>+{fmtGBP(ex.gross)} gross<span style={{display:'block'}}>+{fmtGBP(ex.net)} net</span></span>
                      </div>
                      <div style={{borderTop:'1px dashed color-mix(in srgb, var(--exp) 45%, transparent)',marginTop:'8px',paddingTop:'7px',fontSize:'11.5px',fontWeight:700,lineHeight:1.4,...sky}}>Submit by {submitWindow(cPeriod.end)?.byLong} for {payLabel(cPeriod.month)}. Submitted after that, they're paid in {submitWindow(cPeriod.end)?.next}.</div>
                      </div>
                    );
                    const planned = cEntries.filter(e=>e.date>todayStr).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
                    const section = hasEx && isWide && (
                      <div style={{borderTop:'1px solid var(--border-2)',padding:'8px 0 2px'}}>
                        <div style={{...skyBox,padding:'9px 11px'}}>
                          <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:'8px'}}>
                            <span style={{fontSize:'10px',fontWeight:900,textTransform:'uppercase',letterSpacing:'0.06em',...sky}}>{shiftsLbl} · <span style={{textTransform:'none'}}>{fmtHrs(ex.hrs)}</span></span>
                            <span style={{fontFamily:MONO,fontSize:'11.5px',fontWeight:700,...sky}}>+{fmtGBP(ex.gross)} gross · +{fmtGBP(ex.net)} net</span>
                          </div>
                          {planned.map(e=>{ const c=calcEntry(e); return (
                            <div key={e.id} style={{display:'flex',justifyContent:'space-between',gap:'10px',fontSize:'12.5px',fontWeight:700,...sky,padding:'6px 0 0'}}>
                              <span>{new Date(e.date+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'})} · {fmtHrs(c.h1+c.h2+c.h3)}{e.paRate&&e.paRate!=='None'?` · ${e.paRate}`:''}</span>
                              <span style={{fontFamily:MONO}}>{fmtGBP(c.gross)}</span>
                            </div>); })}
                          <div style={{borderTop:'1px dashed color-mix(in srgb, var(--exp) 45%, transparent)',marginTop:'8px',paddingTop:'7px',fontSize:'12px',fontWeight:700,...sky}}>Submit by {submitWindow(cPeriod.end)?.byLong} and {payLabel(cPeriod.month)} comes to <span style={{fontFamily:MONO,whiteSpace:'nowrap'}}>{fmtGBP(pb.combinedGross+ex.gross)} gross · {fmtGBP(pb.combinedNet+ex.net)} net</span></div><div style={{fontSize:'11.5px',fontWeight:600,marginTop:'3px',...sky}}>Submitted after that, they're paid in {submitWindow(cPeriod.end)?.next}.</div>
                        </div>
                      </div>
                    );
                    return (<>
                      {strip}
                      {periodBreakdownRows({pb, tierHours:pTierHours, tierGross:pTierGross, tierDates:pTierDates, paCount:{PA1:ppa1,PA2:ppa2,PA3:ppa3}, paGross:pPaGross, paDates:pPaDates, toilWorked:pToilWorked, toilBanked:pToilBanked, toilWaiting:pToilWaiting, carmsGroup:g, periodIdx:cIdx, extra:section})}
                    </>);
                  })()}
                </div>
              );
            })()}
            </div>
            {renderFYTotalsCard()}
          </>
        );
      })()}
      </>
      )}
      </div>
    </div>
  );
}
