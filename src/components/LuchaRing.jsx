// Lucha Libre theme only (hidden by CSS in every other theme): a masked
// luchador in a little ring across the Gross pay banner. He's jointed at
// the hips, knees, shoulders and elbows, so he squats to load each jump,
// tucks into his flips, soaks up the landings and pumps his arms as he
// runs. One 16s loop: runs in, front flip ("¡VAMOS!"), backflip, into the
// ropes, double moonsault, flexes ("¡HOLA!"), tope over the top rope.
// Held still, flexing, for anyone who prefers reduced motion. The timings
// are generated from a list of poses (keyframes in index.html).
const SKIN = '#c98a5a', SKIN_FAR = '#a86e42';
const TIGHTS = '#e4007c', TIGHTS_FAR = '#a8005c';
const GOLD = '#ffc93c', RED = '#c8102e', GREEN = '#00805a', INK = '#1d1a16';

const Leg = ({ side, tights }) => (
  <g transform={`translate(${side==='l'?1:-1},0)`}><g className={`lu-hip-${side}`}>
    <rect x="-2.3" y="-0.5" width="4.6" height="9" rx="2.2" fill={tights}/>
    <g transform="translate(0,8)"><g className={`lu-knee-${side}`}>
      <rect x="-2" y="-0.5" width="4" height="7.5" rx="1.9" fill={tights}/>
      <g transform="translate(0,7)"><g className={`lu-ank-${side}`}>
        <path d="M-2.4,-2 L2.4,-2 L4.4,1.4 Q4.4,2.8 3,2.8 L-2.4,2.8 Z" fill="#ffffff" stroke={INK} strokeWidth="0.5"/>
        <rect x="-2.4" y="-0.6" width="4.8" height="1" fill={RED}/>
      </g></g>
    </g></g>
  </g></g>
);
const Arm = ({ side, skin }) => (
  <g transform={`translate(${side==='l'?0.6:-0.6},-11)`}><g className={`lu-sh-${side}`}>
    <rect x="-1.75" y="-0.6" width="3.5" height="7.3" rx="1.75" fill={skin}/>
    <g transform="translate(0,6.5)"><g className={`lu-el-${side}`}>
      <rect x="-1.55" y="-0.5" width="3.1" height="6.3" rx="1.55" fill={skin}/>
      <rect x="-1.9" y="3.4" width="3.8" height="1.6" rx="0.6" fill="#ffffff"/>
      <circle cx="0" cy="6.4" r="1.95" fill={skin}/>
    </g></g>
  </g></g>
);

export function LuchaRing({ wide }) {
  const cls = wide ? ' wide' : '';
  return (
    <svg className={'lucha-ring'+cls} viewBox="0 0 300 92" aria-hidden="true" focusable="false">
      {/* the ring: corner posts, marigold turnbuckle pads, three ropes that give when he hits them */}
      <g>
        <rect x="3" y="38" width="5" height="52" rx="1.5" fill={INK}/>
        <rect x="292" y="38" width="5" height="52" rx="1.5" fill={INK}/>
        {[50,62,74].map(y=>(
          <g key={y}><rect x="1" y={y-3} width="9" height="6" rx="2" fill={GOLD} stroke={INK} strokeWidth="0.8"/><rect x="290" y={y-3} width="9" height="6" rx="2" fill={GOLD} stroke={INK} strokeWidth="0.8"/></g>
        ))}
      </g>
      <g className="lu-ropes">
        <path d="M8 50 Q150 52 292 50" stroke="#ffffff" strokeWidth="2.2" fill="none"/>
        <path d="M8 62 Q150 64 292 62" stroke={GOLD} strokeWidth="2.2" fill="none"/>
        <path d="M8 74 Q150 76 292 74" stroke={GREEN} strokeWidth="2.2" fill="none"/>
      </g>
      <rect x="0" y="88" width="300" height="4" rx="2" fill="rgba(0,0,0,0.25)"/>

      {/* the luchador: position (x), pelvis height (y), spin (r); drawn round his pelvis, scaled up 1.3 */}
      <g className="lu-x"><g className="lu-y"><g className="lu-r"><g transform="scale(1.3)"><g className="lu-drop">
        <Leg side="r" tights={TIGHTS_FAR}/>
        <Leg side="l" tights={TIGHTS}/>
        <g className="lu-torso">
          <g transform="translate(-3.5,-11)"><g className="lu-cape">
            <path d="M0,0 C-1.5,4 -2.5,9 -1.5,15 L4.5,14 C3,9 2.5,4 3,0 Z" fill={GREEN} stroke={GOLD} strokeWidth="0.9"/>
          </g></g>
          <Arm side="r" skin={SKIN_FAR}/>
          <path d="M-4.3,1 L4.3,1 L5.6,-11.5 L-5.2,-11.5 Z" fill={SKIN}/>
          <path d="M2.8,-8.5 Q4.6,-7.4 3.2,-6" stroke={SKIN_FAR} strokeWidth="0.6" fill="none"/>
          <rect x="-4.8" y="-3" width="9.6" height="5" rx="1.4" fill={GOLD}/>
          <rect x="-4.8" y="-3" width="9.6" height="1.2" fill={RED}/>
          <rect x="-1.2" y="-13.6" width="3.2" height="3" fill={SKIN}/>
          {/* the mask: red, with marigold flames round the eyes and a green crest */}
          <circle cx="1" cy="-17.6" r="5" fill={RED}/>
          <path d="M-3.6,-20.6 C-1,-23.8 3,-23.8 5.4,-20.6 C3,-21.8 -1,-21.8 -3.6,-20.6 Z" fill={GREEN}/>
          <path d="M1.4,-18.6 C2.2,-20.4 4.6,-20.4 5.6,-18.6 C4.6,-16.8 2.4,-16.8 1.4,-18.6 Z" fill={GOLD}/>
          <ellipse cx="3.6" cy="-18.6" rx="1.15" ry="0.85" fill="#ffffff"/>
          <ellipse cx="4.2" cy="-15.2" rx="1.2" ry="0.7" fill={SKIN}/>
          <Arm side="l" skin={SKIN}/>
        </g>
      </g></g></g></g></g>

      {/* what he shouts */}
      <g className="lu-say lu-say-1">
        <rect x="168" y="4" width="50" height="17" rx="8.5" fill="#ffffff" stroke={INK} strokeWidth="1.2"/>
        <path d="M176 20.4 L170 28 L184 20.4 Z" fill="#ffffff" stroke={INK} strokeWidth="1.2" strokeLinejoin="round"/>
        <rect x="175" y="19.2" width="10" height="2" fill="#ffffff"/>
        <text x="193" y="16.5" textAnchor="middle" fontFamily="Bungee, Impact, sans-serif" fontSize="9.5" fill={RED}>¡HOLA!</text>
      </g>
      <g className="lu-say lu-say-2">
        <rect x="205" y="10" width="62" height="17" rx="8.5" fill="#ffffff" stroke={INK} strokeWidth="1.2"/>
        <path d="M212 26.4 L205 34 L219 26.4 Z" fill="#ffffff" stroke={INK} strokeWidth="1.2" strokeLinejoin="round"/>
        <rect x="211" y="25.2" width="10" height="2" fill="#ffffff"/>
        <text x="236" y="22.5" textAnchor="middle" fontFamily="Bungee, Impact, sans-serif" fontSize="9.5" fill={RED}>¡VAMOS!</text>
      </g>
    </svg>
  );
}
