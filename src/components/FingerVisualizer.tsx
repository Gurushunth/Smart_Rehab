import React from 'react';

interface FingerVisualizerProps {
  angle: number;
  target: number;
  servo: number;
  estop: boolean;
}

export const FingerVisualizer: React.FC<FingerVisualizerProps> = ({
  angle,
  target,
  servo,
  estop,
}) => {
  const clampedAngle = Math.max(-10, Math.min(110, angle));
  const clampedTarget = Math.max(0, Math.min(110, target));
  const clampedServo = Math.max(0, Math.min(110, servo));

  const computeChain = (totalDeg: number) => {
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const mcp = rad(totalDeg * 0.45);
    const pip = mcp + rad(totalDeg * 0.38);
    const dip = pip + rad(totalDeg * 0.17);

    const p0 = { x: 48, y: 88 };
    const l1 = 52;
    const l2 = 38;
    const l3 = 28;

    const p1 = { x: p0.x + l1 * Math.cos(mcp), y: p0.y + l1 * Math.sin(mcp) };
    const p2 = { x: p1.x + l2 * Math.cos(pip), y: p1.y + l2 * Math.sin(pip) };
    const p3 = { x: p2.x + l3 * Math.cos(dip), y: p2.y + l3 * Math.sin(dip) };
    return { p0, p1, p2, p3 };
  };

  const live = computeChain(clampedAngle);
  const tgt = computeChain(clampedTarget);
  const srv = computeChain(clampedServo);

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3.5 backdrop-blur-sm">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Single-Finger Articulation
        </span>
        {estop ? (
          <span className="rounded bg-zinc-200 px-2 py-0.5 font-mono text-[11px] font-bold text-zinc-950">
            E-STOP ACTIVE
          </span>
        ) : (
          <span className="font-mono text-xs text-zinc-100">{angle.toFixed(1)}°</span>
        )}
      </div>

      <svg
        viewBox="0 0 220 175"
        className="w-full rounded-lg border border-zinc-800 bg-zinc-950"
      >
        {/* Reference axis */}
        <path
          d="M 48 88 L 175 88"
          stroke="#27272a"
          strokeWidth="1"
          strokeDasharray="4 4"
        />
        <text x="178" y="91" fill="#71717a" fontSize="9" fontFamily="monospace">
          0°
        </text>

        {/* Palm / Metacarpal base */}
        <line
          x1="12"
          y1="88"
          x2="48"
          y2="88"
          stroke="#52525b"
          strokeWidth="12"
          strokeLinecap="round"
        />

        {/* Target ghost chain */}
        <polyline
          points={`${tgt.p0.x},${tgt.p0.y} ${tgt.p1.x},${tgt.p1.y} ${tgt.p2.x},${tgt.p2.y} ${tgt.p3.x},${tgt.p3.y}`}
          fill="none"
          stroke="#a1a1aa"
          strokeOpacity="0.55"
          strokeWidth="4"
          strokeDasharray="4 4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Servo tendon indicator */}
        <polyline
          points={`${srv.p0.x},${srv.p0.y} ${srv.p1.x},${srv.p1.y} ${srv.p2.x},${srv.p2.y} ${srv.p3.x},${srv.p3.y}`}
          fill="none"
          stroke="#d4d4d8"
          strokeOpacity="0.35"
          strokeWidth="7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Live finger phalanges */}
        <polyline
          points={`${live.p0.x},${live.p0.y} ${live.p1.x},${live.p1.y} ${live.p2.x},${live.p2.y} ${live.p3.x},${live.p3.y}`}
          fill="none"
          stroke={estop ? '#71717a' : '#f4f4f5'}
          strokeWidth="9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Joint circles */}
        {[live.p0, live.p1, live.p2, live.p3].map((pt, i) => (
          <circle
            key={i}
            cx={pt.x}
            cy={pt.y}
            r={i === 0 ? 5.5 : 4}
            fill="#18181b"
            stroke={estop ? '#a1a1aa' : '#ffffff'}
            strokeWidth="2"
          />
        ))}
      </svg>

      <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-zinc-400">
        <span className="text-zinc-100">Finger: {angle.toFixed(1)}°</span>
        <span className="text-zinc-300">Servo: {servo}°</span>
        <span className="text-zinc-400">Target: {target}°</span>
      </div>
    </div>
  );
};
