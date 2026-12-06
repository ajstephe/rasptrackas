import { useEffect, useRef, useState } from 'react';

// ── page transition styles ──────────────────────────────────────────────────
// vt: true means the style runs through the View Transitions API (old and new
// page animate together); the others are CSS entrances on the incoming tab.
// The CSS for each lives in App.jsx's style block, keyed on html[data-tx].
export const TX_STYLES = {
  nudge:   { label: 'Nudge',   vt: false, blurb: 'What you have now. The new page slides in a touch from the side.' },
  glide:   { label: 'Glide',   vt: true,  blurb: 'The old page drifts out as the new one glides in, following the nav order.' },
  depth:   { label: 'Depth',   vt: true,  blurb: 'The old page sinks back and softens while the new one rises up to meet you.' },
  cascade: { label: 'Cascade', vt: false, blurb: 'Each card drops in one after another, top to bottom.' },
  swipe:   { label: 'Swipe',   vt: true,  blurb: 'Full-width slide, both pages moving together, like flicking between screens.' },
};

export const TX_SPEEDS = [
  { k: 0.75, label: 'Snappy' },
  { k: 1,    label: 'Normal' },
  { k: 1.5,  label: 'Relaxed' },
  { k: 4,    label: 'Slow-mo' },
];

const DEFAULT_STYLE = 'nudge';
const KEY_STYLE = 'ajs_ot_txStyle';
const KEY_SPEED = 'ajs_ot_txSpeed';
const KEY_OPEN = 'ajs_ot_txLabOpen';

const read = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };

// The lab only shows on preview builds and local dev, never on the live
// site, so people using the app never see it. On the live site the style
// is always the default.
export const txLabEnabled = () =>
  typeof window !== 'undefined' && window.location.hostname !== 'rasptrackas.vercel.app';

export const txStyleNow = () => {
  if (!txLabEnabled()) return DEFAULT_STYLE;
  const v = read(KEY_STYLE);
  return TX_STYLES[v] ? v : DEFAULT_STYLE;
};
export const setTxStyleNow = (v) => write(KEY_STYLE, v);
export const txSpeedNow = () => {
  if (!txLabEnabled()) return 1;
  const v = Number(read(KEY_SPEED));
  return TX_SPEEDS.some(s => s.k === v) ? v : 1;
};
export const setTxSpeedNow = (v) => write(KEY_SPEED, String(v));

// Home → More and back again, so both directions get shown.
const TOUR = ['dashboard', 'add', 'months', 'carms', 'graph', 'settings', 'graph', 'carms', 'months', 'add', 'dashboard'];

const supportsVT = () => typeof document !== 'undefined' && !!document.startViewTransition;

export function TransitionLab({ txStyle, txSpeed, onStyle, onSpeed, tab, setTab, isWide }) {
  // Starts open on desktop; on a phone it starts as a small pill so it
  // doesn't sit over the page.
  const [open, setOpen] = useState(() => { const v = read(KEY_OPEN); return v === null ? !!isWide : v !== '0'; });
  const [touring, setTouring] = useState(false);
  const stepRef = useRef(0);

  useEffect(() => { write(KEY_OPEN, open ? '1' : '0'); }, [open]);

  useEffect(() => {
    if (!touring) return;
    stepRef.current = Math.max(0, TOUR.indexOf(tab));
    if (TOUR[stepRef.current] !== tab) { stepRef.current = 0; setTab(TOUR[0]); }
    const gap = Math.round(900 + 700 * txSpeed);
    const id = setInterval(() => {
      stepRef.current += 1;
      if (stepRef.current >= TOUR.length) { setTouring(false); return; }
      setTab(TOUR[stepRef.current]);
    }, gap);
    return () => clearInterval(id);
    // tab left out on purpose: the tour drives it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [touring, txSpeed, setTab]);

  const pos = isWide
    ? { right: '20px', bottom: '20px' }
    : { right: '12px', bottom: 'calc(84px + env(safe-area-inset-bottom))' };

  if (!open) {
    return (
      <button type="button" className="no-print tx-lab" onClick={() => setOpen(true)}
        style={{ position: 'fixed', ...pos, zIndex: 60, display: 'flex', alignItems: 'center', gap: '7px', padding: '9px 14px',
          borderRadius: '999px', border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink)',
          fontFamily: 'inherit', fontSize: '12.5px', fontWeight: 800, cursor: 'pointer', boxShadow: '0 8px 24px rgba(15,23,42,0.18)' }}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--accent,#b8823f)' }} />
        Transition Lab · {TX_STYLES[txStyle].label}
      </button>
    );
  }

  return (
    <div className="no-print tx-lab" role="region" aria-label="Transition Lab"
      style={{ position: 'fixed', ...pos, zIndex: 60, width: isWide ? '300px' : 'min(300px, calc(100vw - 24px))',
        background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--border-2)', borderRadius: '18px',
        boxShadow: '0 18px 50px rgba(15,23,42,0.28)', padding: '14px', fontFamily: 'inherit', boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' }}>
        <div>
          <div style={{ fontSize: '10.5px', fontWeight: 900, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--accent,#b8823f)' }}>Preview only</div>
          <div style={{ fontSize: '16px', fontWeight: 900, letterSpacing: '-0.2px' }}>Transition Lab</div>
        </div>
        <button type="button" onClick={() => { setTouring(false); setOpen(false); }} aria-label="Minimise"
          style={{ background: 'var(--chip-bg)', border: 'none', borderRadius: '8px', padding: '5px 9px', fontFamily: 'inherit', fontSize: '11.5px', fontWeight: 800, color: 'var(--muted)', cursor: 'pointer' }}>Hide</button>
      </div>

      <div role="radiogroup" aria-label="Transition style" style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '12px' }}>
        {Object.entries(TX_STYLES).map(([id, s]) => {
          const on = id === txStyle;
          const noVT = s.vt && !supportsVT();
          return (
            <button key={id} type="button" role="radio" aria-checked={on} onClick={() => onStyle(id)}
              style={{ textAlign: 'left', display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '8px 10px', borderRadius: '11px',
                border: on ? '1.5px solid var(--accent,#b8823f)' : '1.5px solid transparent', background: on ? 'var(--tint-brass)' : 'var(--surface-2)',
                fontFamily: 'inherit', color: 'var(--ink)', cursor: 'pointer' }}>
              <span aria-hidden="true" style={{ marginTop: '3px', width: 12, height: 12, flexShrink: 0, borderRadius: '50%',
                border: `2px solid ${on ? 'var(--accent,#b8823f)' : 'var(--border-2)'}`, background: on ? 'var(--accent,#b8823f)' : 'transparent', boxShadow: on ? 'inset 0 0 0 2px var(--surface)' : 'none' }} />
              <span style={{ minWidth: 0 }}>
                <span style={{ fontSize: '13.5px', fontWeight: 900 }}>{s.label}</span>
                {id === 'nudge' && <span style={{ marginLeft: 6, fontSize: '10px', fontWeight: 800, color: 'var(--quiet)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>current</span>}
                {(isWide || on) && <span style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: 'var(--muted)', lineHeight: 1.35, marginTop: '1px' }}>
                  {noVT ? 'This browser can’t run this one, so it falls back to Nudge.' : s.blurb}
                </span>}
              </span>
            </button>
          );
        })}
      </div>

      <div style={{ marginTop: '12px', fontSize: '10.5px', fontWeight: 900, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--quiet)' }}>Speed</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '4px', marginTop: '5px', background: 'var(--surface-2)', borderRadius: '10px', padding: '3px' }}>
        {TX_SPEEDS.map(sp => (
          <button key={sp.k} type="button" aria-pressed={sp.k === txSpeed} onClick={() => onSpeed(sp.k)}
            style={{ border: 'none', borderRadius: '8px', padding: '6px 0', fontFamily: 'inherit', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer',
              background: sp.k === txSpeed ? 'var(--surface)' : 'transparent', color: sp.k === txSpeed ? 'var(--ink)' : 'var(--muted)',
              boxShadow: sp.k === txSpeed ? '0 1px 3px rgba(15,23,42,0.15)' : 'none' }}>{sp.label}</button>
        ))}
      </div>

      <button type="button" onClick={() => setTouring(t => !t)}
        style={{ marginTop: '12px', width: '100%', border: 'none', borderRadius: '11px', padding: '10px', fontFamily: 'inherit', fontSize: '13px', fontWeight: 900, cursor: 'pointer',
          background: touring ? 'var(--chip-bg)' : 'var(--navy)', color: touring ? 'var(--ink)' : '#fff' }}>
        {touring ? 'Stop tour' : '▶  Play tour through every tab'}
      </button>
      {isWide && <div style={{ marginTop: '8px', fontSize: '11px', fontWeight: 600, color: 'var(--quiet)', lineHeight: 1.4 }}>
        Or just use the app as normal. Your pick stays on this device until we choose one for everyone.
      </div>}
    </div>
  );
}
