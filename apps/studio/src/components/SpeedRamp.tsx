import { useState } from 'react';

const presets = [
  { name: '慢入快出', values: [0.5, 0.75, 1, 1.5, 2] },
  { name: '突出瞬间', values: [2, 1, 0.5, 1, 2] },
  { name: '快速过渡', values: [1, 2, 3, 2, 1] },
];

export function SpeedRamp({ apply }: { apply: (speeds: number[]) => void }) {
  const [speeds, set] = useState(presets[1].values);
  return <details className="text-[11px] text-[var(--text-secondary)]">
    <summary className="cursor-pointer py-1">分段变速 · 保持音调</summary>
    <div className="flex justify-between py-2">{presets.map(p => <button key={p.name} className="px-1.5 py-0.5 rounded hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]" onClick={() => set(p.values)}>{p.name}</button>)}</div>
    <svg viewBox="0 0 240 78" className="w-full bg-[var(--bg-panel)] rounded-lg" aria-label="分段速度预览">
      <path d="M 0 54 H 240" stroke="var(--border-control)" strokeDasharray="3 4" />
      <path d={'M0 '+(70-speeds[0]*16)+speeds.map(s => ' V'+(70-s*16)+' h48').join('')} fill="none" stroke="var(--accent)" strokeWidth="2" />
    </svg>
    <div className="grid grid-cols-5 gap-1 mt-2">{speeds.map((s,i) => <label key={i} className="text-center tabular-nums">{s}×
      <input className="w-full accent-[var(--accent)]" type="range" min="0.25" max="4" step="0.25" value={s} aria-label={`第 ${i+1} 段速度`} onChange={e => set(speeds.map((n,j) => i === j ? Number(e.target.value) : n))} />
    </label>)}</div>
    <p className="my-2 text-[var(--text-secondary)]">将原片等分为 5 段，并移动同轨后续片段。其他轨道不随动，可一步撤销。</p>
    <button className="rounded-md bg-[var(--accent)] text-white w-full py-1.5" onClick={() => apply(speeds)}>应用分段变速</button>
  </details>;
}
