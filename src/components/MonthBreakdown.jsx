import { useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../lib/useFocusTrap.js';
import { useEscapeToClose } from '../lib/useEscapeToClose.js';
import { useBackButtonCloses } from '../lib/useBackButtonCloses.js';
import { fmtGBP, payLabel } from '../lib/format.js';
import { Ico } from './Icons.jsx';

// What one bar on Home's Overview chart is made of: gross overtime and PA
// submitted, still to submit and planned. Lines at zero are left out, and
// the total only shows when there's more than one line to add up.
// `c` is a chart column: { p, future, g, t, e, ot }.
const STRIPE = 'repeating-linear-gradient(135deg, var(--exp) 0 4px, color-mix(in srgb, var(--exp) 50%, white) 4px 8px)';
function Rows({ c, MONO, big }) {
  const rows = [['Submitted', c.g, '#059669'], ['To submit', c.t, '#dc2626'], ['Planned', c.e, STRIPE]].filter(([, v]) => v > 0.005);
  const line = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '18px', padding: big ? '8px 0' : '3px 0', fontSize: big ? '14.5px' : '12.5px', fontWeight: 700, color: 'var(--ink)' };
  const fig = { fontFamily: MONO, fontWeight: 600, whiteSpace: 'nowrap' };
  if (!rows.length) return <div style={{ ...line, color: 'var(--quiet)' }}>No overtime or PA</div>;
  return <>
    {rows.map(([l, v, bg]) => (
      <div key={l} style={line}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><i style={{ width: '10px', height: '10px', borderRadius: '3px', background: bg, flexShrink: 0 }}/>{l}</span>
        <span style={fig}>{fmtGBP(v)}</span>
      </div>
    ))}
    {rows.length > 1 && (
      <div style={{ ...line, fontWeight: 900, borderTop: '1px solid var(--border)', marginTop: '4px', paddingTop: big ? '10px' : '6px' }}>
        <span>Total if all claimed</span><span style={{ ...fig, fontWeight: 700 }}>{fmtGBP(c.ot)}</span>
      </div>
    )}
  </>;
}
const Sub = () => <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--quiet)' }}>Gross overtime &amp; PA</span>;

// Mouse (or keyboard focus) on a computer: a small box by the bar. It never
// takes the pointer, so the bar under it still clicks through to Summary.
export function MonthHover({ c, rect, onHide, MONO }) {
  useEffect(() => {
    window.addEventListener('scroll', onHide, true);
    return () => window.removeEventListener('scroll', onHide, true);
  }, [onHide]);
  const W = 240, x = Math.max(8, Math.min(window.innerWidth - W - 8, rect.left + rect.width / 2 - W / 2));
  const above = rect.top > 190;
  return createPortal(
    <div role="tooltip" id="month-hover" style={{ position: 'fixed', left: x, width: W, boxSizing: 'border-box', ...(above ? { bottom: window.innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }), zIndex: 900, pointerEvents: 'none', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '12px', boxShadow: '0 10px 30px rgba(0,0,0,0.22)', padding: '10px 14px', fontFamily: 'var(--app-font)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', marginBottom: '4px' }}>
        <span style={{ fontSize: '13px', fontWeight: 900, color: 'var(--ink)' }}>{payLabel(c.p.month)}</span><Sub/>
      </div>
      <Rows c={c} MONO={MONO}/>
    </div>, document.body);
}

// Tapping a bar on a phone or folding phone: the same figures in a pop-up.
export function MonthPopup({ c, onClose, onSummary, MONO, BRASS }) {
  const boxRef = useRef(null);
  useFocusTrap(true, boxRef);
  useEscapeToClose(true, onClose, { top: true });
  useBackButtonCloses(true, onClose, { top: true });
  return createPortal(
    <div onClick={onClose} className="ov-in" style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.4)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', fontFamily: 'var(--app-font)' }}>
      <div ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`${payLabel(c.p.month)} overtime breakdown`} onClick={e => e.stopPropagation()} className="alert-pop"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '18px', boxShadow: '0 24px 64px rgba(0,0,0,0.28)', width: '100%', maxWidth: '340px', boxSizing: 'border-box', padding: '16px 18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          <div style={{ flex: 1 }}><div style={{ fontSize: '16px', fontWeight: 900, color: 'var(--ink)' }}>{payLabel(c.p.month)}</div><Sub/></div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'var(--surface-2)', border: 'none', borderRadius: '10px', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}><Ico n="x" s={14} c="var(--muted)"/></button>
        </div>
        <Rows c={c} MONO={MONO} big/>
        <button type="button" onClick={onSummary} style={{ width: '100%', marginTop: '12px', padding: '11px', border: 'none', borderRadius: '11px', background: 'var(--tint-brass)', color: BRASS, fontFamily: 'inherit', fontSize: '13.5px', fontWeight: 900, cursor: 'pointer' }}>See shifts in Summary</button>
      </div>
    </div>, document.body);
}
