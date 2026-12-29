import React, { useEffect, useRef, useState } from 'react';
import type { DiagnosticsThresholds, TelemetrySample } from '../types/telemetry';

interface OscilloscopeCanvasProps {
  samples: TelemetrySample[];
  thresholds: DiagnosticsThresholds;
  paused: boolean;
  onTogglePause: () => void;
  windowSeconds: number;
  onChangeWindowSeconds: (sec: number) => void;
}

export const OscilloscopeCanvas: React.FC<OscilloscopeCanvasProps> = ({
  samples,
  thresholds,
  paused,
  onTogglePause,
  windowSeconds,
  onChangeWindowSeconds,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [autoScaleAdc, setAutoScaleAdc] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [frozenSamples, setFrozenSamples] = useState<TelemetrySample[] | null>(null);
  const [containerWidth, setContainerWidth] = useState(600);

  const maxCount = Math.max(20, windowSeconds * 20);
  const visibleSamples = paused && frozenSamples ? frozenSamples : samples.slice(-maxCount);

  const handleTogglePauseClick = () => {
    if (!paused) {
      setFrozenSamples(samples.slice(-maxCount));
    } else {
      setFrozenSamples(null);
    }
    onTogglePause();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = container.getBoundingClientRect();
    const width = Math.max(320, Math.floor(rect.width));
    setContainerWidth(width);
    const height = 400;

    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background (deep charcoal grey)
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, width, height);

    const padLeft = 52;
    const padRight = 16;
    const plotW = width - padLeft - padRight;

    const topPane = { y: 16, h: 168 };
    const botPane = { y: 214, h: 164 };

    // Draw pane backgrounds & borders
    for (const pane of [topPane, botPane]) {
      ctx.fillStyle = '#121215';
      ctx.fillRect(padLeft, pane.y, plotW, pane.h);
      ctx.strokeStyle = '#27272a';
      ctx.lineWidth = 1;
      ctx.strokeRect(padLeft, pane.y, plotW, pane.h);
    }

    // Pane titles
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = '#a1a1aa';
    ctx.fillText('FLEX SENSOR ADC (RAW vs FILTERED)', padLeft + 8, topPane.y + 15);
    ctx.fillText('FINGER KINEMATICS & SERVO (°)', padLeft + 8, botPane.y + 15);

    // Determine ADC Y-range
    let adcMin = 0;
    let adcMax = thresholds.adcMax;
    if (autoScaleAdc && visibleSamples.length > 0) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of visibleSamples) {
        if (s.raw < lo) lo = s.raw;
        if (s.filt < lo) lo = s.filt;
        if (s.raw > hi) hi = s.raw;
        if (s.filt > hi) hi = s.filt;
      }
      const span = Math.max(120, hi - lo);
      adcMin = Math.max(0, Math.floor(lo - span * 0.15));
      adcMax = Math.min(thresholds.adcMax, Math.ceil(hi + span * 0.15));
    }

    const angleMin = -10;
    const angleMax = 115;

    // Horizontal gridlines & Y labels
    ctx.font = '10px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const drawGridY = (
      pane: { y: number; h: number },
      minVal: number,
      maxVal: number,
      unit: string
    ) => {
      const steps = 4;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const y = pane.y + pane.h - frac * pane.h;
        const val = Math.round(minVal + frac * (maxVal - minVal));

        ctx.strokeStyle = i === 0 || i === steps ? '#27272a' : 'rgba(82, 82, 91, 0.32)';
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();

        ctx.fillStyle = '#71717a';
        ctx.fillText(`${val}${unit}`, padLeft - 6, y);
      }
    };

    drawGridY(topPane, adcMin, adcMax, '');
    drawGridY(botPane, angleMin, angleMax, '°');

    // Vertical time gridlines
    const vSteps = 5;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= vSteps; i++) {
      const x = padLeft + (i / vSteps) * plotW;
      ctx.strokeStyle = 'rgba(82, 82, 91, 0.25)';
      ctx.beginPath();
      ctx.moveTo(x, topPane.y);
      ctx.lineTo(x, topPane.y + topPane.h);
      ctx.moveTo(x, botPane.y);
      ctx.lineTo(x, botPane.y + botPane.h);
      ctx.stroke();

      const secAgo = -Math.round(((vSteps - i) / vSteps) * windowSeconds);
      ctx.fillStyle = '#71717a';
      ctx.fillText(`${secAgo}s`, x, botPane.y + botPane.h + 5);
    }

    if (visibleSamples.length === 0) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '13px ui-sans-serif, system-ui, sans-serif';
      ctx.fillStyle = '#71717a';
      ctx.fillText(
        'Waiting for telemetry... Connect ESP32/Arduino or enable "Simulate Hardware"',
        padLeft + plotW / 2,
        topPane.y + topPane.h / 2
      );
      ctx.restore();
      return;
    }

    const xForIdx = (idx: number) => {
      const offset = maxCount - visibleSamples.length;
      return padLeft + ((offset + idx) / Math.max(1, maxCount - 1)) * plotW;
    };

    const yForAdc = (val: number) => {
      const norm = (val - adcMin) / Math.max(1, adcMax - adcMin);
      return topPane.y + topPane.h - Math.max(0, Math.min(1, norm)) * topPane.h;
    };

    const yForAngle = (val: number) => {
      const norm = (val - angleMin) / (angleMax - angleMin);
      return botPane.y + botPane.h - Math.max(0, Math.min(1, norm)) * botPane.h;
    };

    // Highlight E-STOP bands in bottom pane
    ctx.fillStyle = 'rgba(244, 244, 245, 0.12)';
    for (let i = 0; i < visibleSamples.length; i++) {
      if (visibleSamples[i].estop === 1) {
        const x0 = xForIdx(i);
        const x1 = i < visibleSamples.length - 1 ? xForIdx(i + 1) : x0 + plotW / maxCount;
        ctx.fillRect(x0, botPane.y, Math.max(2, x1 - x0), botPane.h);
      }
    }

    // Helper to draw a polyline
    const drawTrace = (
      color: string,
      lineWidth: number,
      getY: (s: TelemetrySample) => number,
      dashed = false
    ) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineJoin = 'round';
      if (dashed) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      for (let i = 0; i < visibleSamples.length; i++) {
        const x = xForIdx(i);
        const y = getY(visibleSamples[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    // Top Pane: Raw ADC (mid-grey) & Filtered ADC (bright crisp light grey)
    drawTrace('rgba(161, 161, 170, 0.5)', 1.25, (s) => yForAdc(s.raw));
    drawTrace('#f4f4f5', 2, (s) => yForAdc(s.filt));

    // Mark noise spikes on top pane
    for (let i = 0; i < visibleSamples.length; i++) {
      const s = visibleSamples[i];
      if (Math.abs(s.raw - s.filt) >= thresholds.spikeDeltaAdc) {
        const sx = xForIdx(i);
        const sy = yForAdc(s.raw);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#52525b';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Bottom Pane: Target (dashed zinc-400), Servo (zinc-300), Finger Angle (white-grey)
    drawTrace('#a1a1aa', 1.5, (s) => yForAngle(s.target), true);
    drawTrace('#d4d4d8', 1.8, (s) => yForAngle(s.servo));
    drawTrace('#ffffff', 2.2, (s) => yForAngle(s.angle));

    // Hover crosshair
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visibleSamples.length) {
      const hx = xForIdx(hoverIdx);
      ctx.strokeStyle = 'rgba(212, 212, 216, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, topPane.y);
      ctx.lineTo(hx, botPane.y + botPane.h);
      ctx.stroke();
      ctx.setLineDash([]);

      const s = visibleSamples[hoverIdx];
      const dots = [
        { y: yForAdc(s.raw), color: '#a1a1aa' },
        { y: yForAdc(s.filt), color: '#f4f4f5' },
        { y: yForAngle(s.angle), color: '#ffffff' },
        { y: yForAngle(s.servo), color: '#d4d4d8' },
      ];
      for (const d of dots) {
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(hx, d.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }, [visibleSamples, thresholds, autoScaleAdc, hoverIdx, windowSeconds, maxCount]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || visibleSamples.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const padLeft = 52;
    const padRight = 16;
    const plotW = rect.width - padLeft - padRight;
    if (x < padLeft || x > padLeft + plotW) {
      setHoverIdx(null);
      setHoverPos(null);
      return;
    }

    const offset = maxCount - visibleSamples.length;
    const ratio = (x - padLeft) / plotW;
    const idx = Math.round(ratio * (maxCount - 1) - offset);
    if (idx >= 0 && idx < visibleSamples.length) {
      setHoverIdx(idx);
      setHoverPos({ x, y });
    } else {
      setHoverIdx(null);
      setHoverPos(null);
    }
  };

  const hoveredSample =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visibleSamples.length
      ? visibleSamples[hoverIdx]
      : null;

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 shadow-lg backdrop-blur-sm">
      {/* Toolbar */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="flex items-center gap-1.5 text-zinc-400">
            <span className="h-2 w-2 rounded-full bg-zinc-400" />
            Raw ADC
          </span>
          <span className="flex items-center gap-1.5 text-zinc-100">
            <span className="h-2 w-2 rounded-full bg-zinc-100" />
            Filtered ADC
          </span>
          <span className="flex items-center gap-1.5 text-white">
            <span className="h-2 w-2 rounded-full bg-white" />
            Angle (°)
          </span>
          <span className="flex items-center gap-1.5 text-zinc-300">
            <span className="h-2 w-2 rounded-full bg-zinc-300" />
            Servo (°)
          </span>
          <span className="flex items-center gap-1.5 text-zinc-400">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-zinc-400" />
            Target (°)
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-zinc-700 bg-zinc-950 p-0.5 text-xs">
            {[5, 10, 20, 30].map((sec) => (
              <button
                key={sec}
                onClick={() => onChangeWindowSeconds(sec)}
                className={`rounded-md px-2 py-1 font-mono transition ${
                  windowSeconds === sec
                    ? 'bg-zinc-700 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>

          <button
            onClick={() => setAutoScaleAdc((v) => !v)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              autoScaleAdc
                ? 'border-zinc-500 bg-zinc-700/60 text-zinc-100'
                : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {autoScaleAdc ? 'Auto-Scale ADC' : `Fixed 0–${thresholds.adcMax}`}
          </button>

          <button
            onClick={handleTogglePauseClick}
            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              paused
                ? 'border-zinc-400 bg-zinc-600/50 text-white'
                : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
            }`}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </div>

      {/* Canvas */}
      <div ref={containerRef} className="relative w-full select-none">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => {
            setHoverIdx(null);
            setHoverPos(null);
          }}
          className="block w-full cursor-crosshair rounded-lg"
        />

        {hoveredSample && hoverPos && (
          <div
            className="pointer-events-none absolute z-10 rounded-lg border border-zinc-700 bg-zinc-950/95 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 shadow-xl"
            style={{
              left: Math.min(hoverPos.x + 12, containerWidth - 195),
              top: 12,
            }}
          >
            <div className="mb-0.5 text-zinc-400">
              t={hoveredSample.t}ms | dt={Math.round(hoveredSample.dtMs)}ms
            </div>
            <div className="text-zinc-300">
              raw: {hoveredSample.raw} | Δ={Math.abs(hoveredSample.raw - hoveredSample.filt)}
            </div>
            <div className="text-zinc-100">filt: {hoveredSample.filt}</div>
            <div className="text-white">
              angle: {hoveredSample.angle}° | servo: {hoveredSample.servo}°
            </div>
            <div className="text-zinc-400">
              target: {hoveredSample.target}° {hoveredSample.estop ? '| E-STOP' : ''}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
