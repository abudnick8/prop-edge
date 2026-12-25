// Decorative field art only. No feed, status, outcome or refresh semantics.
function Ball({sport}: {sport:string}) {
  switch (sport.toUpperCase()) {
    case "NFL": return <g transform="rotate(-30)">
      <path d="M-10 0 Q0 -13 10 0 Q0 13 -10 0" fill="#b35b36" stroke="#713c27"/>
      <path d="M-4 0h8M-2 -2v4M0 -2v4M2 -2v4" stroke="#fff5db" strokeWidth="1.15"/>
    </g>;
    case "NBA": return <g stroke="#673923" fill="none">
      <circle r="8" fill="#f28b41"/>
      <path d="M-8 0h16M0 -8v16M-5 -6q6 6 0 12M5 -6q-6 6 0 12"/>
    </g>;
    case "NHL": return <g>
      <rect x="-8" y="-3" width="16" height="8" rx="3" fill="#131e30" stroke="#608595"/>
      <ellipse cy="-2" rx="8" ry="3" fill="#42586d" stroke="#b2d4dc"/>
      <path d="M-5 2h10" stroke="#8db4b7"/>
    </g>;
    case "MLB": return <g>
      <circle r="8" fill="#fffdf6" stroke="#647784"/>
      <path d="M-5 -6q6 6 0 12M5 -6q-6 6 0 12" fill="none" stroke="#ab3e36" strokeWidth="1.8" strokeDasharray="1.7 1"/>
    </g>;
    default: return <g>
      <circle r="8" fill="#167e79" stroke="#10515a"/>
      <path d="M-5 0 0 -5 5 0 0 5Z" fill="#f3cf79"/>
      <circle r="2" fill="#fff7da"/>
    </g>;
  }
}

export function PlayMark({sport="", compact=false, dark=false}: {sport?:string; compact?:boolean; dark?:boolean}) {
  const end=compact?40:72;
  const path="M10 24 Q"+(end+10)/2+" -4 "+end+" 24";
  return <svg aria-hidden="true" focusable="false" viewBox={"0 0 "+(end+10)+" 34"}
    className={"ciq-play"+(compact?" ciq-play-small":"")} data-sport={sport.toUpperCase()}>
    <g fill="none" stroke={dark?"#a0dcce":"#247779"} strokeLinecap="round" strokeWidth="1.8">
      <path d={path} strokeDasharray="2 5" opacity=".7"/>
      <circle cx={end} cy="24" r="3.5"/>
    </g>
    <g transform="translate(10 24)">
      <g className="ciq-flight"><g className="ciq-spin"><Ball sport={sport}/></g></g>
    </g>
  </svg>;
}
