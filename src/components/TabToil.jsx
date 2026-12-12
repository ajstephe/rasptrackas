import { AppSelect } from './AppSelect.jsx';
import { useState } from 'react';
import { fmtHrs } from '../lib/format.js';
import { localDateStr } from '../lib/payPeriods.js';
import { addMonthsISO, TOIL_EXPIRY_MONTHS } from '../lib/toilExpiry.js';
import { Ico } from './Icons.jsx';
import { useCountUp } from '../lib/useCountUp.js';

// ─── TOIL tab ────────────────────────────────────────────────────────────────
// Balance, a "Record TOIL taken" form, then the ledger — newest entry first,
// one column, each row showing the balance after it. Desktop sets the
// ledger out as a table. Everything it needs comes in as props rather than
// closing over App()'s state directly.
export function TabToil({ isWide, S, MONO, setDatePickerFor, setDatePickerMonth, toilLedger, showEntryById, BRASS, toilTakenForm, setToilTakenForm, addToilTaken, deleteToilTaken, animClass='fi' }) {
  // Counts up/down instead of jumping whenever the balance changes —
  // logging a TOIL shift or recording hours taken in the form below.
  const animatedBalance = useCountUp(toilLedger.balance);
  // Removing a "taken" row asks first, same as every other delete in the
  // app; deleteToilTaken also offers an Undo toast afterwards (App.jsx).
  const [confirmDelId, setConfirmDelId] = useState(null);
  const overdrawn = toilLedger.balance < 0;
  const days = toilLedger.balance / 8;
  // Shifts whose TOIL is waiting to be submitted sit at the top, apart from
  // the dated history — they aren't in the balance yet, so they carry no
  // running "bal" figure and would break the column if slotted in by date.
  const pending = toilLedger.pending || [];
  const pendingHours = toilLedger.pendingHours || 0;
  const rows = [...pending, ...[...toilLedger.rows].reverse()];

  const lbl = {display:'block',fontSize:'9.5px',fontWeight:900,letterSpacing:'0.06em',textTransform:'uppercase',color:'var(--quiet)',marginBottom:'4px'};
  const field = {...S.inp,padding:'9px 10px',width:'100%',boxSizing:'border-box'};
  const setQuick = h => setToilTakenForm({...toilTakenForm, hours:String(h), minutes:'00'});
  const quickOn = h => String(toilTakenForm.hours)===String(h) && (toilTakenForm.minutes||'00')==='00';

  const balanceCard = (
    <div style={{background:overdrawn?'var(--tint-red)':'var(--tint-purple)',border:'1.5px solid var(--border-2)',borderRadius:'16px',padding:'16px',display:'flex',flexDirection:'column',justifyContent:'center',marginBottom:isWide?0:'12px'}}>
      <div style={{fontSize:'10px',fontWeight:900,color:overdrawn?'var(--text-red-deep)':'var(--tag-purple)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'4px'}}>TOIL balance{overdrawn?' · overdrawn':''}</div>
      <div style={{fontFamily:MONO,fontSize:'27px',fontWeight:600,color:overdrawn?'var(--text-red-deep)':'var(--text-purple-deep)'}}>{fmtHrs(animatedBalance)}</div>
      <div style={{fontSize:'11.5px',fontWeight:700,color:overdrawn?'var(--text-red-deep)':'var(--tag-purple)',marginTop:'2px'}}>{Math.abs(days)<0.005?'None banked yet':<>About {Math.abs(days).toFixed(1)} {Math.abs(days).toFixed(1)==='1.0'?'day':'days'}{overdrawn?' overdrawn':''} at 8h a day</>}</div>
      {pendingHours>0&&(
        <div style={{marginTop:'10px',display:'flex',alignItems:'center',gap:'7px',background:'var(--surface)',borderRadius:'10px',padding:'8px 10px',fontSize:'11.5px',fontWeight:700,color:'var(--tag-purple)'}}>
          <Ico n="clock" s={13} c="var(--tag-purple)" w={2.2}/>
          <span>+{fmtHrs(pendingHours)} more once {pending.length===1?'1 shift is':`${pending.length} shifts are`} submitted</span>
        </div>
      )}
    </div>
  );

  const shortDateY = d => new Date(d+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'});
  // TOIL expires three months after it's banked; whatever's left is paid as
  // overtime in the pay month it expires (lib/toilExpiry.js).
  const upcoming = toilLedger.upcoming || [];
  const expiredRows = toilLedger.expired || [];
  const today = localDateStr();
  const daysTo = d => Math.round((new Date(d+'T12:00:00') - new Date(today+'T12:00:00'))/86400000);
  const longDate = d => { const dt = new Date(d+'T12:00:00'); return dt.toLocaleDateString('en-GB', isWide || dt.getFullYear()!==new Date().getFullYear() ? {weekday:'short',day:'numeric',month:'short',year:'numeric'} : {weekday:'short',day:'numeric',month:'short'}); };
  const paidSoFar = expiredRows.reduce((a,r)=>a+(r.paid||0),0);
  // How expiry works, in full (rules in lib/toilExpiry.js). Always on the
  // page, folded away under a one-line gist so it doesn't crowd the tab.
  const dm = d => new Date(d+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'}).replace(/\bSep\b/,'Sept');
  const exExpiry = addMonthsISO(today, TOIL_EXPIRY_MONTHS);
  const helpPoints = [
    ['When the clock starts', `TOIL is banked the day the shift is marked submitted, not the day you worked it. It lasts ${TOIL_EXPIRY_MONTHS} months from then. Shifts still waiting to submit aren't banked yet, so their clock hasn't started.`],
    ['Example', `Submitted today, ${dm(today)}, it expires on ${dm(exExpiry)}. If that month is shorter, it's the month's last day (30 Nov → 28 Feb). You can still take it on the expiry day itself.`],
    ['Oldest first', 'Time off you record comes off your oldest TOIL first, so the hours closest to expiring get used up before newer ones.'],
    ['Booking ahead', 'TOIL taken on a future date can only come from hours that are still in date on that day.'],
    ['If it expires', "Whatever's left isn't lost. It's paid as overtime at the rate you earned it (1.33×, 1.5× or 2×), in the pay month that covers the expiry date, as if submitted that day. It shows in the ledger as Expired and in Summary as expired TOIL."],
  ];
  const expiryHelp = (
    <details className="toil-help" style={{marginBottom:'2px'}}>
      <summary style={{cursor:'pointer',listStyle:'none',display:'flex',alignItems:'flex-start',gap:'8px',fontSize:'12px',fontWeight:600,color:'var(--muted)',lineHeight:1.5}}>
        <span style={{flex:1,minWidth:0}}>TOIL expires {TOIL_EXPIRY_MONTHS} months after it's banked. Anything left then is paid as overtime.</span>
        <span style={{flexShrink:0,display:'inline-flex',alignItems:'center',gap:'4px',fontWeight:800,color:'var(--text-amber-deep)'}}>How it works<span className="toil-help-chev" style={{display:'inline-flex',transition:'transform 0.2s'}}><Ico n="cD" s={11} c="var(--text-amber-deep)" w={2.6}/></span></span>
      </summary>
      <div style={{display:'flex',flexDirection:'column',gap:'8px',marginTop:'10px',padding:'12px',borderRadius:'10px',background:'var(--tint-amber)'}}>
        {helpPoints.map(([h,t])=>(
          <div key={h}>
            <div style={{fontSize:'12px',fontWeight:900,color:'var(--text-amber-deep)'}}>{h}</div>
            <div style={{fontSize:'12px',fontWeight:600,color:'var(--ink)',lineHeight:1.5,marginTop:'1px'}}>{t}</div>
          </div>
        ))}
      </div>
    </details>
  );
  const hasExpiry = upcoming.length>0 || expiredRows.length>0;
  const expiryCard = (
    <div style={{...S.card,marginBottom:'12px',borderLeft:'4px solid #d97706'}}>
      <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'4px'}}>
        <Ico n="clock" s={16} c="#d97706" w={2.4}/>
        <div style={{fontSize:'14px',fontWeight:900,color:'var(--ink)'}}>{hasExpiry?"Use it or it's paid":'How TOIL expiry works'}</div>
      </div>
      <div style={{marginBottom:upcoming.length?'10px':'4px'}}>{expiryHelp}</div>
      {upcoming.slice(0,4).map(b=>{ const n = daysTo(b.expiresOn), soon = n<=28;
        return (
          <div key={b.id} style={{display:'grid',gridTemplateColumns:'auto minmax(0,1fr) auto',columnGap:'12px',alignItems:'center',padding:'9px 10px',borderRadius:'10px',marginTop:'6px',background:soon?'var(--tint-amber)':'var(--surface-2)'}}>
            <span style={{fontFamily:MONO,fontSize:'15px',fontWeight:700,color:soon?'var(--text-amber-deep)':'var(--text-purple-deep)'}}>{fmtHrs(b.left)}</span>
            <span style={{minWidth:0}}>
              <span style={{display:'block',fontSize:'12.5px',fontWeight:800,color:soon?'var(--text-amber-deep)':'var(--ink)'}}>Expires {longDate(b.expiresOn)}{n>=0?` · ${n===0?'today':n===1?'tomorrow':`${n} days`}`:''}</span>
              <span style={{display:'block',fontSize:'11px',fontWeight:600,color:'var(--quiet)',marginTop:'1px'}}>From {b.note}, banked {shortDateY(b.date)}</span>
            </span>
            <span style={{textAlign:'right'}}>
              <span style={{display:'block',fontFamily:MONO,fontSize:'12.5px',fontWeight:700,color:'var(--ink)'}}>£{b.valueLeft.toFixed(2)}</span>
              <span style={{display:'block',fontSize:'10.5px',fontWeight:700,color:'var(--quiet)'}}>if unused · {b.paysIn ? b.paysIn.split(' ')[0].slice(0,3)+' pay' : ''}</span>
            </span>
          </div>);
      })}
      {upcoming.length>4&&<div style={{fontSize:'11.5px',fontWeight:700,color:'var(--quiet)',marginTop:'6px'}}>+ {upcoming.length-4} more later</div>}
      {expiredRows.length>0&&<div style={{display:'flex',alignItems:'center',gap:'7px',marginTop:'10px',fontSize:'12px',fontWeight:700,color:'var(--text-amber-deep)'}}>
        <Ico n="cash" s={14} c="var(--text-amber-deep)"/>
        <span>Expired so far: {fmtHrs(expiredRows.reduce((a,r)=>a-r.hours,0))}, paid as £{paidSoFar.toFixed(2)} overtime</span>
      </div>}
    </div>
  );

  const takenForm = (
    <div style={{...S.card,marginBottom:isWide?0:'12px',display:'flex',flexDirection:'column',gap:'9px'}}>
      <div style={{...S.lbl,fontSize:'11px'}}>Record TOIL taken</div>
      <div style={{display:'grid',gridTemplateColumns:'minmax(0,1.4fr) minmax(0,0.8fr) minmax(0,0.8fr)',gap:'8px'}}>
        <label style={{minWidth:0}}><span style={lbl}>Date</span>
          {/* The app's own date picker on every screen, as Log Overtime does. */}
          <button type="button" onClick={()=>{ setDatePickerMonth((toilTakenForm.date||'').slice(0,7)||localDateStr().slice(0,7)); setDatePickerFor('toil'); }} style={{...field,display:'flex',alignItems:'center',gap:'8px',textAlign:'left',cursor:'pointer',fontFamily:'inherit',fontSize:'14px',fontWeight:700}}>
              <Ico n="cal" s={14} c="var(--quiet)"/>{toilTakenForm.date ? new Date(toilTakenForm.date+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric'}).replace(/\bSep\b/,'Sept') : 'Choose a date'}
            </button>
        </label>
        <label style={{minWidth:0}}><span style={lbl}>Hours</span>
          <input type="number" min="0" step="1" inputMode="numeric" placeholder="0" style={{...field,textAlign:'center'}} value={toilTakenForm.hours} onChange={e=>setToilTakenForm({...toilTakenForm,hours:e.target.value})}/>
        </label>
        <label style={{minWidth:0}}><span style={lbl}>Minutes</span>
          <span style={{position:'relative',display:'block'}}>
            <AppSelect aria-label="Minutes" style={{...field,padding:'9px 20px 9px 8px',textAlign:'center',appearance:'none'}} value={toilTakenForm.minutes} onChange={e=>setToilTakenForm({...toilTakenForm,minutes:e.target.value})}>
              <option value="00">00</option>
              <option value="15">15</option>
              <option value="30">30</option>
              <option value="45">45</option>
            </AppSelect>
            <span style={{position:'absolute',right:'6px',top:'50%',transform:'translateY(-50%)',pointerEvents:'none',display:'flex'}}><Ico n="cD" s={11} c="var(--quiet)" w={2.5}/></span>
          </span>
        </label>
      </div>
      {/* Shortcuts for the two amounts people take most — they only fill
          the Hours/Minutes boxes above, which stay editable. */}
      <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
        {[[4,'Half day · 4h'],[8,'Full day · 8h']].map(([h,t])=>(
          <button key={h} type="button" aria-pressed={quickOn(h)} onClick={()=>setQuick(h)} style={{border:quickOn(h)?'1.5px solid #7c3aed':'1.5px solid transparent',background:'var(--tint-purple)',color:'var(--tag-purple)',borderRadius:'9px',padding:'6px 10px',fontWeight:800,fontSize:'11.5px',fontFamily:'inherit',cursor:'pointer'}}>{t}</button>
        ))}
      </div>
      <input type="text" aria-label="Note" placeholder="Note (optional)" style={field} value={toilTakenForm.note} onChange={e=>setToilTakenForm({...toilTakenForm,note:e.target.value})}/>
      <button onClick={addToilTaken} style={{width:'100%',background:'#7c3aed',color:'#fff',border:'none',borderRadius:'11px',padding:'12px',fontWeight:900,fontSize:'13px',cursor:'pointer',fontFamily:'inherit'}}>Record TOIL taken</button>
    </div>
  );

  const removeCtl = l => l.type!=='taken' ? null : (confirmDelId===l.rawId ? (
    <span style={{display:'inline-flex',alignItems:'center',gap:'5px'}}>
      <span style={{fontSize:'10.5px',fontWeight:700,color:'var(--text-red-deep)'}}>Delete?</span>
      <button onClick={()=>setConfirmDelId(null)} style={{background:'var(--surface)',border:'1.5px solid var(--border-2)',borderRadius:'7px',padding:'3px 8px',color:'var(--muted)',fontWeight:900,fontSize:'12px',fontFamily:'inherit',cursor:'pointer'}}>Cancel</button>
      <button onClick={()=>{ setConfirmDelId(null); deleteToilTaken(l.rawId); }} aria-label="Delete this TOIL taken" style={{background:'#dc2626',border:'none',borderRadius:'7px',padding:'3px 8px',color:'#fff',fontWeight:900,fontSize:'12px',fontFamily:'inherit',cursor:'pointer'}}>Delete</button>
    </span>
  ) : (
    <button onClick={()=>setConfirmDelId(l.rawId)} aria-label="Delete this TOIL taken" style={{display:'inline-flex',alignItems:'center',gap:'3px',background:'none',border:'none',padding:0,color:'var(--text-red-deep)',fontWeight:800,fontSize:'11px',fontFamily:'inherit',cursor:'pointer'}}>
      <Ico n="trash" s={10} c="var(--text-red-deep)"/> Delete
    </button>
  ));
  // Adds the year for anything outside this calendar year, so rows from
  // different years can't be mistaken for each other.
  const shortDate = d => { const dt = new Date(d+'T12:00:00'); return dt.toLocaleDateString('en-GB', dt.getFullYear()===new Date().getFullYear() ? {day:'numeric',month:'short'} : {day:'numeric',month:'short',year:'numeric'}); };
  const change = l => <span style={{color:l.type==='pending'?'var(--tag-purple)':l.type==='earned'?'var(--text-green-deep)':l.type==='expired'?'var(--text-amber-deep)':'var(--text-red-deep)'}}>{l.hours>=0?'+':''}{fmtHrs(l.hours)}</span>;
  const expTag = l => { const x = l.expiry; if (!x) return '';
    return x.status==='active' ? ` · ${x.left < l.hours-1e-6 ? fmtHrs(x.left)+' left, ' : ''}expires ${shortDate(x.expiresOn)}` : x.status==='expired' ? ` · ${x.used>1e-6?fmtHrs(x.used)+' used, ':''}rest expired` : ' · all used'; };
  const sub = l => l.type==='pending' ? 'Waiting to submit · not in balance yet' : l.type==='earned' ? (l.detail||'Banked from a shift')+expTag(l) : l.type==='expired' ? l.detail : (l.note==='TOIL taken' ? '' : 'TOIL taken');

  // Rows from a shift open that shift in Summary.
  const fromShift = l => !!(l.entryId && showEntryById);
  const rowProps = l => fromShift(l) ? {
    role:'button', tabIndex:0, className:'tap-row', title:'Show this shift',
    onClick:()=>showEntryById(l.entryId),
    onKeyDown:ev=>{ if(ev.key==='Enter'||ev.key===' '){ ev.preventDefault(); showEntryById(l.entryId); } },
  } : {};
  const viewLink = <span style={{display:'inline-flex',alignItems:'center',gap:'3px',color:BRASS,fontWeight:800,fontSize:'11.5px',whiteSpace:'nowrap'}}>View shift<Ico n="cR" s={10} c={BRASS} w={2.6}/></span>;

  const key = (
    <div style={{display:'flex',flexWrap:'wrap',columnGap:'16px',rowGap:'4px',fontSize:'11px',color:'var(--muted)',fontWeight:700,margin:'4px 2px 8px'}}>
      <span style={{display:'flex',alignItems:'center',gap:'6px'}}><span style={{width:'9px',height:'9px',borderRadius:'3px',background:'#059669'}}/>Banked from a shift</span>
      <span style={{display:'flex',alignItems:'center',gap:'6px'}}><span style={{width:'9px',height:'9px',borderRadius:'3px',background:'#dc2626'}}/>TOIL taken</span>
      {expiredRows.length>0&&<span style={{display:'flex',alignItems:'center',gap:'6px'}}><span style={{width:'9px',height:'9px',borderRadius:'3px',background:'#d97706'}}/>Expired, paid as overtime</span>}
      {pending.length>0&&<span style={{display:'flex',alignItems:'center',gap:'6px'}}><span style={{width:'9px',height:'9px',borderRadius:'3px',background:'#7c3aed'}}/>Waiting to submit</span>}
    </div>
  );

  return (
    <div className={animClass} style={{padding:'14px',paddingBottom:'calc(96px + env(safe-area-inset-bottom))'}}>
      <h2 style={{fontSize:'19px',fontWeight:900,color:'var(--ink)',marginBottom:'14px',letterSpacing:'-0.5px'}}>TOIL</h2>

      {isWide ? (
        <div style={{display:'grid',gridTemplateColumns:'1fr 1.3fr',gap:'16px',alignItems:'stretch',marginBottom:'16px'}}>{balanceCard}{takenForm}</div>
      ) : (<>{balanceCard}{expiryCard}{takenForm}</>)}
      {isWide&&expiryCard}

      <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:'8px',margin:'6px 2px 2px'}}><div style={{...S.lbl,fontSize:'11px'}}>Ledger · newest first</div>{rows.some(fromShift)&&<span style={{fontSize:'11.5px',fontWeight:600,color:'var(--quiet)'}}>{isWide?'Click':'Tap'} a shift to see it</span>}</div>
      {key}
      {rows.length===0 ? (
        <div style={{textAlign:'center',padding:'22px 10px 26px'}}>
          <div style={{width:'44px',height:'44px',borderRadius:'50%',background:'var(--tint-purple)',display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 10px'}}>
            <Ico n="moon" s={19} c="#7c3aed" w={2}/>
          </div>
          <div style={{fontSize:'13px',fontWeight:800,color:'var(--ink)',marginBottom:'3px'}}>No TOIL activity yet</div>
          <div style={{fontSize:'11px',color:'var(--quiet)',fontWeight:600}}>Log a shift as TOIL or Mix, or record TOIL taken above</div>
        </div>
      ) : isWide ? (
        <div style={{...S.card,padding:0,overflowX:'auto'}}>
          <table style={{width:'100%',borderCollapse:'collapse',fontSize:'13px'}}>
            <thead><tr>
              {['Date','What','Change','Balance',''].map((h,i)=>(
                <th key={i} style={{fontSize:'9.5px',fontWeight:900,letterSpacing:'0.07em',textTransform:'uppercase',color:'var(--quiet)',textAlign:i===2||i===3?'right':'left',padding:'11px 14px',borderBottom:'1px solid var(--border)'}}>{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {rows.map(l=>(
                <tr key={l.id} {...rowProps(l)} style={{borderBottom:'1px solid var(--border-2)',...(fromShift(l)?{cursor:'pointer'}:{}),...(l.type==='pending'?{background:'var(--tint-purple)'}:{})}}>
                  <td style={{padding:'10px 14px',fontFamily:MONO,fontSize:'12px',color:'var(--muted)',whiteSpace:'nowrap'}}>{shortDate(l.date)}</td>
                  <td style={{padding:'10px 14px'}}><span style={{fontWeight:800,color:'var(--ink)'}}>{l.note}</span> {sub(l)&&<span style={{color:'var(--quiet)',fontSize:'12px'}}>· {sub(l)}</span>}</td>
                  <td style={{padding:'10px 14px',fontFamily:MONO,fontWeight:700,textAlign:'right',whiteSpace:'nowrap'}}>{change(l)}</td>
                  <td style={{padding:'10px 14px',fontFamily:MONO,fontWeight:700,textAlign:'right',whiteSpace:'nowrap',color:l.balanceAfter<0?'var(--text-red-deep)':l.type==='pending'?'var(--quiet)':'var(--ink)'}}>{l.type==='pending'?'—':fmtHrs(l.balanceAfter)}</td>
                  <td style={{padding:'10px 14px',textAlign:'right',whiteSpace:'nowrap'}}>{fromShift(l)?viewLink:removeCtl(l)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{...S.card,padding:0}}>
          {rows.map((l,i)=>(
            <div key={l.id} {...rowProps(l)} style={{...(fromShift(l)?{cursor:'pointer'}:{}),display:'grid',gridTemplateColumns:'auto minmax(0,1fr) auto 10px',columnGap:'12px',rowGap:'2px',alignItems:'center',padding:'12px 14px',borderTop:i?'1px solid var(--border-2)':'none',...(l.type==='pending'?{background:'var(--tint-purple)',borderRadius:i?0:'16px 16px 0 0'}:{})}}>
              <span style={{fontFamily:MONO,fontSize:'11px',color:'var(--muted)',whiteSpace:'nowrap'}}>{shortDate(l.date)}</span>
              <span style={{fontSize:'13.5px',fontWeight:800,color:'var(--ink)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{l.note}</span>
              <span style={{fontFamily:MONO,fontSize:'14px',fontWeight:700,textAlign:'right'}}>{change(l)}</span>
              <span style={{gridRow:'span 2',display:'flex',alignItems:'center',justifyContent:'flex-end'}}>{fromShift(l)&&<Ico n="cR" s={11} c="var(--quiet)" w={2.6}/>}</span>
              <span/>
              <span style={{fontSize:'11px',color:'var(--quiet)',display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap'}}>{sub(l)}{removeCtl(l)}</span>
              <span style={{fontFamily:MONO,fontSize:'10.5px',color:'var(--quiet)',textAlign:'right',whiteSpace:'nowrap'}}>{l.type==='pending'?'—':`Balance ${fmtHrs(l.balanceAfter)}`}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
