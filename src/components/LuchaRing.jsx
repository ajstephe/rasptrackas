// Lucha Libre theme only (hidden by CSS in every other theme): a masked
// luchador in a little ring across the Gross pay banner. One 16s loop:
// he runs in, springboards into a front flip, backflips on the spot, bounces
// off the far ropes into a double moonsault, flexes for the crowd
// ("¡ARRIBA!") and finishes with a tope out over the top rope. Held still,
// mid-pose, for anyone who prefers reduced motion.
export function LuchaRing({ wide }) {
  const cls = wide ? ' wide' : '';
  const SKIN = '#c98a5a', PINK = '#ff2d87', GOLD = '#ffd400', CYAN = '#00c2ff';
  return (
    <svg className={'lucha-ring'+cls} viewBox="0 0 300 92" aria-hidden="true" focusable="false">
      {/* the ring: corner posts with padded turnbuckles, three ropes that give when he hits them */}
      <g className="lu-posts">
        <rect x="3" y="38" width="5" height="52" rx="1.5" fill="#1b1030"/>
        <rect x="292" y="38" width="5" height="52" rx="1.5" fill="#1b1030"/>
        {[[50,PINK],[62,'#ffffff'],[74,CYAN]].map(([y,c])=>(
          <g key={y}><rect x="1" y={y-3} width="9" height="6" rx="2" fill={c}/><rect x="290" y={y-3} width="9" height="6" rx="2" fill={c}/></g>
        ))}
      </g>
      <g className="lu-ropes">
        <path d="M8 50 Q150 52 292 50" stroke={PINK} strokeWidth="2" fill="none"/>
        <path d="M8 62 Q150 64 292 62" stroke="#ffffff" strokeWidth="2" fill="none"/>
        <path d="M8 74 Q150 76 292 74" stroke={CYAN} strokeWidth="2" fill="none"/>
      </g>
      <rect x="0" y="88" width="300" height="4" rx="2" fill="rgba(0,0,0,0.25)"/>

      {/* the luchador: position (x), height (y), spin (r); drawn with his middle at 0,0 and feet at y=20, then scaled up by 1.3 */}
      <g className="lu-x"><g className="lu-y"><g className="lu-r"><g transform="scale(1.3)">
        <path className="lu-cape" d="M-6,-10 C-15,-5 -19,5 -18,16 L-10,14 C-11,6 -9,-3 -4,-8 Z" fill={CYAN} stroke={GOLD} strokeWidth="1"/>
        <rect x="-5.5" y="3" width="4.5" height="12" rx="1.5" fill={PINK}/>
        <rect x="1" y="3" width="4.5" height="12" rx="1.5" fill={PINK}/>
        <rect x="-6" y="13" width="5.5" height="7" rx="1.5" fill="#ffffff"/>
        <rect x="0.5" y="13" width="5.5" height="7" rx="1.5" fill="#ffffff"/>
        <rect x="-6" y="15" width="5.5" height="1.3" fill={PINK}/><rect x="0.5" y="15" width="5.5" height="1.3" fill={PINK}/>
        <path d="M-7.5,-11 L7.5,-11 L5.5,0.5 L-5.5,0.5 Z" fill={SKIN}/>
        <rect x="-6.5" y="0" width="13" height="5" rx="1.5" fill={GOLD}/>
        <g className="lu-arms-down">
          <rect x="-10.5" y="-11" width="3.6" height="11" rx="1.8" fill={SKIN}/>
          <rect x="6.9" y="-11" width="3.6" height="11" rx="1.8" fill={SKIN}/>
          <rect x="-10.8" y="-2" width="4.2" height="3" rx="1.2" fill="#ffffff"/><rect x="6.6" y="-2" width="4.2" height="3" rx="1.2" fill="#ffffff"/>
        </g>
        <g className="lu-arms-up">
          <path d="M-7,-10 L-13,-12 L-13,-20" stroke={SKIN} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
          <path d="M7,-10 L13,-12 L13,-20" stroke={SKIN} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
          <circle cx="-13" cy="-21" r="2.3" fill="#ffffff"/><circle cx="13" cy="-21" r="2.3" fill="#ffffff"/>
        </g>
        {/* the mask: pink with a gold flame round each eye and a crest over the top */}
        <circle cx="0" cy="-16.5" r="5.8" fill={PINK}/>
        <path d="M0,-22.3 C1.8,-20 1.8,-17.5 0,-15.6 C-1.8,-17.5 -1.8,-20 0,-22.3 Z" fill={GOLD}/>
        <path d="M-5.4,-17.8 C-4.2,-19.8 -1.6,-19.6 -0.9,-17.4 C-1.8,-15.6 -4.4,-15.6 -5.4,-17.8 Z" fill={GOLD}/>
        <path d="M5.4,-17.8 C4.2,-19.8 1.6,-19.6 0.9,-17.4 C1.8,-15.6 4.4,-15.6 5.4,-17.8 Z" fill={GOLD}/>
        <ellipse cx="-3" cy="-17.5" rx="1.3" ry="0.95" fill="#ffffff"/>
        <ellipse cx="3" cy="-17.5" rx="1.3" ry="0.95" fill="#ffffff"/>
        <ellipse cx="0" cy="-13.4" rx="1.7" ry="0.95" fill={SKIN}/>
      </g></g></g></g>

      {/* what he shouts */}
      <g className="lu-say lu-say-1">
        <rect x="168" y="6" width="62" height="17" rx="8.5" fill="#ffffff"/>
        <path d="M176 22 L171 29 L183 22 Z" fill="#ffffff"/>
        <text x="199" y="18.5" textAnchor="middle" fontFamily="Bungee, Impact, sans-serif" fontSize="9.5" fill={PINK}>¡ARRIBA!</text>
      </g>
      <g className="lu-say lu-say-2">
        <rect x="206" y="12" width="46" height="17" rx="8.5" fill="#ffffff"/>
        <path d="M212 28 L205 35 L219 28 Z" fill="#ffffff"/>
        <text x="229" y="24.5" textAnchor="middle" fontFamily="Bungee, Impact, sans-serif" fontSize="9.5" fill={PINK}>¡OLÉ!</text>
      </g>
    </svg>
  );
}
