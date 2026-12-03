// The headline as a picture: one account, the direct dependencies its code
// comes in through, and the project. Drawn as plain SVG so it is on screen
// with the sentence, before any graph library loads.
const MAX = 5;

export function HeadlineGraph({ account, via, project, onOpen }: { account: string; via: string[]; project: string; onOpen: () => void }) {
  const shown = via.slice(0, MAX);
  const more = via.length - shown.length;
  const rows = shown.length + (more > 0 ? 1 : 0);
  const gap = 30;
  const h = Math.max(rows * gap + 20, 90);
  const y = (i: number) => 10 + gap / 2 + i * gap + (h - 20 - rows * gap) / 2;
  const mid = h / 2;
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const label = `${account} can publish code that comes into ${project} through ${via.length} direct ${via.length === 1 ? "dependency" : "dependencies"}: ${via.join(", ")}. Open the full graph.`;
  return (
    <button className="headline-graph" onClick={onOpen} aria-label={label} title="Open the full graph">
      <svg viewBox={`0 0 400 ${h}`} role="img" aria-hidden="true">
        <defs>
          <marker id="hg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#b91c1c" />
          </marker>
        </defs>
        {Array.from({ length: rows }, (_, i) => (
          <g key={i}>
            <path d={`M 40 ${mid} C 90 ${mid}, 100 ${y(i)}, 150 ${y(i)}`} fill="none" stroke="#a78bfa" strokeWidth="1.5" strokeDasharray="4 3" />
            <path d={`M ${174 + (i < shown.length ? cut(shown[i], 16).length : 11) * 6.6} ${y(i)} C 318 ${y(i)}, 318 ${mid}, 346 ${mid}`} fill="none" stroke="#b91c1c" strokeWidth="1.5" markerEnd="url(#hg-arrow)" />
          </g>
        ))}
        <rect x="20" y={mid - 14} width="28" height="28" transform={`rotate(45 34 ${mid})`} fill="#a78bfa" />
        <text x="34" y={mid + 34} textAnchor="middle" className="hg-account">{cut(account, 14)}</text>
        {shown.map((d, i) => (
          <g key={d}>
            <circle cx="156" cy={y(i)} r="6" fill="#ef4444" />
            <text x="168" y={y(i) + 4} className="hg-dep">{cut(d, 16)}</text>
          </g>
        ))}
        {more > 0 && <text x="150" y={y(shown.length) + 4} className="hg-more">and {more} more</text>}
        <rect x="350" y={mid - 12} width="24" height="24" rx="5" fill="#f43f5e" />
        <text x="398" y={mid + 30} textAnchor="end" className="hg-project">{cut(project, 16)}</text>
      </svg>
      <span className="hg-legend" aria-hidden="true">Dashed: {cut(account, 14)} can publish a package somewhere inside each of these. Red arrow: that code runs in your project. Opens the full graph.</span>
    </button>
  );
}
