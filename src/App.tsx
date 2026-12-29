import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnomalyLogPanel } from './components/AnomalyLogPanel';
import { FingerVisualizer } from './components/FingerVisualizer';
import { OscilloscopeCanvas } from './components/OscilloscopeCanvas';
import { ParticlesBackground } from './components/ParticlesBackground';
import {
  computeSignalMetrics,
  createAnomalyEntry,
  detectSampleAnomalies,
  exportAnomaliesJson,
  exportTelemetryCsv,
} from './services/diagnostics';
import { WebSerialClient } from './services/serialClient';
import { HardwareSimulator } from './services/simulator';
import {
  getWebSerial,
  type AnomalyEntry,
  type DiagnosticsThresholds,
  type SerialCommand,
  type ServoMode,
  type SimulatorFaultConfig,
  type TelemetryPacket,
  type TelemetrySample,
} from './types/telemetry';

const MAX_BUFFER_SAMPLES = 2400; // 2 minutes @ 20 Hz
const MAX_RAW_LINES = 200;
const MAX_ANOMALIES = 400;

export function App() {
  const serialClientRef = useRef<WebSerialClient | null>(null);
  const simulatorRef = useRef<HardwareSimulator | null>(null);
  const lastSampleRef = useRef<TelemetrySample | null>(null);

  const getSerialClient = () => {
    if (!serialClientRef.current) serialClientRef.current = new WebSerialClient();
    return serialClientRef.current;
  };
  const getSimulator = () => {
    if (!simulatorRef.current) simulatorRef.current = new HardwareSimulator();
    return simulatorRef.current;
  };

  const [connectionMode, setConnectionMode] = useState<'disconnected' | 'serial' | 'simulator'>(
    'disconnected'
  );
  const [portLabel, setPortLabel] = useState<string>('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [samples, setSamples] = useState<TelemetrySample[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyEntry[]>([]);
  const [rawLines, setRawLines] = useState<string[]>([]);
  const [malformedCount, setMalformedCount] = useState(0);

  const [paused, setPaused] = useState(false);
  const [windowSeconds, setWindowSeconds] = useState(10);

  // Control states
  const [servoMode, setServoMode] = useState<ServoMode>('assist');
  const [targetAngle, setTargetAngle] = useState<number>(45);
  const [maxCalAngle, setMaxCalAngle] = useState<number>(90);

  // Thresholds (12-bit ESP32 default; switchable to 10-bit Uno)
  const [adcBits, setAdcBits] = useState<12 | 10>(12);
  const [spikeDeltaAdc, setSpikeDeltaAdc] = useState<number>(120);

  const thresholds: DiagnosticsThresholds = useMemo(
    () => ({
      adcMax: adcBits === 12 ? 4095 : 1023,
      spikeDeltaAdc,
      lagMs: 120,
    }),
    [adcBits, spikeDeltaAdc]
  );

  // Simulator faults
  const [faults, setFaults] = useState<SimulatorFaultConfig>({
    enabled: false,
    injectNoiseSpikes: false,
    injectCableLag: false,
    injectDrift: false,
    injectLooseWire: false,
  });

  const thresholdsRef = useRef(thresholds);
  useEffect(() => {
    thresholdsRef.current = thresholds;
  }, [thresholds]);

  const appendRawLine = useCallback((line: string) => {
    setRawLines((prev) => {
      const next = [...prev, line];
      return next.length > MAX_RAW_LINES ? next.slice(-MAX_RAW_LINES) : next;
    });
  }, []);

  const pushAnomaly = useCallback((entry: AnomalyEntry) => {
    setAnomalies((prev) => [entry, ...prev].slice(0, MAX_ANOMALIES));
  }, []);

  const handleIncomingPacket = useCallback(
    (pkt: TelemetryPacket, rawLine: string) => {
      const hostTs = Date.now();
      const prev = lastSampleRef.current;
      const dtMs = prev ? Math.max(1, hostTs - prev.hostTs) : 50;
      const mcuDtMs = prev ? Math.max(0, pkt.t - prev.t) : 50;

      const sample: TelemetrySample = {
        ...pkt,
        hostTs,
        dtMs,
        mcuDtMs,
      };
      lastSampleRef.current = sample;

      appendRawLine(rawLine);

      const detected = detectSampleAnomalies(sample, prev, thresholdsRef.current);
      if (detected.length > 0) {
        for (const ev of detected) {
          pushAnomaly(createAnomalyEntry(ev.kind, ev.severity, ev.message, pkt.t, ev.value));
        }
      }

      setSamples((existing) => {
        const next = [...existing, sample];
        return next.length > MAX_BUFFER_SAMPLES ? next.slice(-MAX_BUFFER_SAMPLES) : next;
      });
    },
    [appendRawLine, pushAnomaly]
  );

  const handleMalformedLine = useCallback(
    (line: string, reason: string) => {
      setMalformedCount((c) => c + 1);
      appendRawLine(`ERR> ${line}`);
      pushAnomaly(
        createAnomalyEntry('MALFORMED_LINE', 'warn', `Malformed serial line: ${reason}`, null, line.slice(0, 60))
      );
    },
    [appendRawLine, pushAnomaly]
  );

  useEffect(() => {
    simulatorRef.current?.setFaults(faults);
  }, [faults]);

  useEffect(() => {
    return () => {
      simulatorRef.current?.stop();
      serialClientRef.current?.disconnect().catch(() => undefined);
    };
  }, []);

  const sendCommand = useCallback(
    async (cmd: SerialCommand) => {
      if (connectionMode === 'simulator') {
        const resp = simulatorRef.current?.handleCommand(cmd);
        if (resp) appendRawLine(resp);
        return;
      }
      if (connectionMode === 'serial') {
        try {
          await serialClientRef.current?.sendCommand(cmd, (tx) => appendRawLine(`TX> ${tx}`));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to send command';
          setErrorBanner(msg);
        }
      }
    },
    [connectionMode, appendRawLine]
  );

  const connectSerial = async () => {
    setErrorBanner(null);
    if (connectionMode === 'simulator') {
      simulatorRef.current?.stop();
      setFaults((f) => ({ ...f, enabled: false }));
    }
    try {
      const info = await getSerialClient().connect(115200, {
        onPacket: handleIncomingPacket,
        onMalformedLine: handleMalformedLine,
        onDisconnect: (reason) => {
          setConnectionMode('disconnected');
          setPortLabel('');
          pushAnomaly(
            createAnomalyEntry(
              'LINK_EVENT',
              'warn',
              reason ? `Serial disconnected: ${reason}` : 'Serial port disconnected',
              null
            )
          );
        },
      });
      lastSampleRef.current = null;
      setConnectionMode('serial');
      setPortLabel(`USB 115200 (${info.usbInfo})`);
      pushAnomaly(createAnomalyEntry('LINK_EVENT', 'info', `Connected via Web Serial (${info.usbInfo})`, null));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open serial port';
      setErrorBanner(msg);
    }
  };

  const disconnectSerial = async () => {
    await serialClientRef.current?.disconnect();
    setConnectionMode('disconnected');
    setPortLabel('');
    pushAnomaly(createAnomalyEntry('LINK_EVENT', 'info', 'Serial port closed by user', null));
  };

  const toggleSimulator = async () => {
    setErrorBanner(null);
    if (connectionMode === 'simulator') {
      simulatorRef.current?.stop();
      setConnectionMode('disconnected');
      setFaults((f) => ({ ...f, enabled: false }));
      pushAnomaly(createAnomalyEntry('LINK_EVENT', 'info', 'Hardware simulator stopped', null));
      return;
    }

    if (connectionMode === 'serial') {
      await serialClientRef.current?.disconnect();
    }

    lastSampleRef.current = null;
    setPortLabel('Virtual ESP32 @ 20 Hz');
    setConnectionMode('simulator');
    setFaults((f) => ({ ...f, enabled: true }));
    getSimulator().start(handleIncomingPacket, appendRawLine);
    pushAnomaly(createAnomalyEntry('LINK_EVENT', 'info', 'Hardware simulator started (20 Hz)', null));
  };

  const latest = samples.length > 0 ? samples[samples.length - 1] : null;
  const isEstop = latest?.estop === 1;
  const metrics = useMemo(() => computeSignalMetrics(samples, malformedCount), [samples, malformedCount]);
  const webSerialAvailable = getWebSerial() !== null;

  const handleModeChange = (mode: ServoMode) => {
    setServoMode(mode);
    void sendCommand({ cmd: 'mode', val: mode });
  };

  const handleTargetChange = (val: number) => {
    setTargetAngle(val);
    void sendCommand({ cmd: 'target', val });
  };

  const handleEstopToggle = () => {
    const nextVal: 0 | 1 = isEstop ? 0 : 1;
    void sendCommand({ cmd: 'estop', val: nextVal });
  };

  const handleCalMin = () => {
    void sendCommand({ cmd: 'cal_min' });
    pushAnomaly(
      createAnomalyEntry('CALIBRATION_EVENT', 'info', 'Sent 0° (flat) calibration command', latest?.t ?? null)
    );
  };

  const handleCalMax = () => {
    void sendCommand({ cmd: 'cal_max', val: maxCalAngle });
    pushAnomaly(
      createAnomalyEntry(
        'CALIBRATION_EVENT',
        'info',
        `Sent ${maxCalAngle}° (max flex) calibration command`,
        latest?.t ?? null
      )
    );
  };

  const handleCalReset = () => {
    void sendCommand({ cmd: 'cal_reset' });
    pushAnomaly(
      createAnomalyEntry('CALIBRATION_EVENT', 'info', 'Sent calibration reset command', latest?.t ?? null)
    );
  };

  return (
    <div className="relative min-h-screen bg-zinc-950 text-zinc-100">
      <ParticlesBackground />

      <div className="relative z-10">
        {/* Header */}
        <header className="sticky top-0 z-20 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 font-mono text-sm font-bold text-zinc-100 shadow-inner shadow-zinc-700/40">
                SR
              </div>
              <div>
                <h1 className="text-base font-semibold tracking-tight text-zinc-100">
                  Smart Rehab Glove — Bench Diagnostics
                </h1>
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        connectionMode === 'serial'
                          ? 'bg-zinc-100 shadow-[0_0_8px_#f4f4f5]'
                          : connectionMode === 'simulator'
                            ? 'bg-zinc-300 shadow-[0_0_8px_#d4d4d8]'
                            : 'bg-zinc-700'
                      }`}
                    />
                    {connectionMode === 'disconnected' ? 'Disconnected' : portLabel}
                  </span>
                  <span>•</span>
                  <span className="font-mono text-[11px] text-zinc-500">100% Offline • 115200 Baud</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* ADC resolution selector */}
              <div className="flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs">
                <button
                  onClick={() => setAdcBits(12)}
                  className={`rounded-md px-2.5 py-1 font-mono transition ${
                    adcBits === 12 ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  ESP32 12-bit
                </button>
                <button
                  onClick={() => setAdcBits(10)}
                  className={`rounded-md px-2.5 py-1 font-mono transition ${
                    adcBits === 10 ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Uno 10-bit
                </button>
              </div>

              {/* Simulate Hardware Toggle */}
              <button
                onClick={toggleSimulator}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  connectionMode === 'simulator'
                    ? 'border-zinc-400 bg-zinc-700 text-white'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500'
                }`}
              >
                {connectionMode === 'simulator' ? 'Stop Simulator' : 'Simulate Hardware'}
              </button>

              {/* Web Serial Connect / Disconnect */}
              {connectionMode === 'serial' ? (
                <button
                  onClick={disconnectSerial}
                  className="rounded-lg border border-zinc-500 bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:bg-zinc-700"
                >
                  Disconnect USB
                </button>
              ) : (
                <button
                  onClick={connectSerial}
                  disabled={!webSerialAvailable}
                  title={
                    webSerialAvailable
                      ? 'Connect to ESP32/Arduino COM port at 115200 baud'
                      : 'Web Serial requires Chrome or Edge'
                  }
                  className="rounded-lg bg-zinc-200 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 shadow-sm transition hover:bg-white disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-600"
                >
                  Connect USB Serial
                </button>
              )}

              {/* E-STOP */}
              <button
                onClick={handleEstopToggle}
                disabled={connectionMode === 'disconnected'}
                className={`rounded-lg px-4 py-1.5 text-xs font-bold tracking-wide uppercase transition disabled:opacity-40 ${
                  isEstop
                    ? 'animate-pulse border border-white bg-zinc-100 text-zinc-950 shadow-lg shadow-white/20'
                    : 'border border-zinc-500 bg-zinc-800 text-zinc-100 hover:bg-zinc-200 hover:text-zinc-950'
                }`}
              >
                {isEstop ? 'CLEAR E-STOP' : 'E-STOP'}
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-[1440px] space-y-4 p-4">
          {!webSerialAvailable && (
            <div className="rounded-lg border border-zinc-700 bg-zinc-900/80 px-3.5 py-2 text-xs text-zinc-300 backdrop-blur-sm">
              Web Serial API (<code>navigator.serial</code>) is not available in this browser. Use{' '}
              <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong> on <code>localhost</code> for live
              USB COM port streaming, or use <strong>Simulate Hardware</strong> right now.
            </div>
          )}

          {errorBanner && (
            <div className="flex items-center justify-between rounded-lg border border-zinc-600 bg-zinc-900/90 px-3.5 py-2 text-xs text-zinc-200 backdrop-blur-sm">
              <span>{errorBanner}</span>
              <button onClick={() => setErrorBanner(null)} className="text-zinc-300 underline">
                Dismiss
              </button>
            </div>
          )}

          {/* KPI Strip */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 backdrop-blur-sm">
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Flex ADC (Raw / Filt)
              </div>
              <div className="mt-1 flex items-baseline gap-2 font-mono">
                <span className="text-xl font-bold text-zinc-100">{latest ? latest.filt : '--'}</span>
                <span className="text-xs text-zinc-400">raw {latest ? latest.raw : '--'}</span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                |Δ| = {latest ? Math.abs(latest.raw - latest.filt) : 0} counts
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 backdrop-blur-sm">
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                RMS Noise / Jitter
              </div>
              <div
                className={`mt-1 font-mono text-xl font-bold ${
                  metrics.rmsNoiseAdc > 45
                    ? 'text-white'
                    : metrics.rmsNoiseAdc > 20
                      ? 'text-zinc-200'
                      : 'text-zinc-300'
                }`}
              >
                {metrics.rmsNoiseAdc.toFixed(1)} <span className="text-xs font-normal">ADC</span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                Peak-to-Peak: {metrics.peakToPeakJitterAdc} counts
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 backdrop-blur-sm">
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Baseline Drift (10s)
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-zinc-100">
                {metrics.driftAdc >= 0 ? '+' : ''}
                {metrics.driftAdc.toFixed(1)}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-500">ADC counts (window Δ)</div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 backdrop-blur-sm">
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Link Rate (Target 20 Hz)
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-zinc-100">
                {metrics.packetRateHz.toFixed(1)} <span className="text-xs font-normal">Hz</span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                avg {metrics.avgDtMs}ms | max {metrics.maxDtMs}ms
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 backdrop-blur-sm">
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Finger / Servo
              </div>
              <div className="mt-1 flex items-baseline gap-2 font-mono">
                <span className="text-xl font-bold text-white">
                  {latest ? `${latest.angle.toFixed(1)}°` : '--'}
                </span>
                <span className="text-xs text-zinc-300">
                  servo {latest ? `${latest.servo}°` : '--'}
                </span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                target {latest ? `${latest.target}°` : `${targetAngle}°`}
              </div>
            </div>
          </section>

          {/* Main Workspace Grid */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left 8 Columns: Oscilloscope + Logs */}
            <div className="space-y-4 lg:col-span-8">
              <OscilloscopeCanvas
                samples={samples}
                thresholds={thresholds}
                paused={paused}
                onTogglePause={() => setPaused((p) => !p)}
                windowSeconds={windowSeconds}
                onChangeWindowSeconds={setWindowSeconds}
              />

              <AnomalyLogPanel
                anomalies={anomalies}
                rawLines={rawLines}
                onClearAnomalies={() => setAnomalies([])}
                onExportCsv={() => exportTelemetryCsv(samples)}
                onExportAnomalies={() => exportAnomaliesJson(anomalies)}
                sampleCount={samples.length}
              />
            </div>

            {/* Right 4 Columns: Finger Visualizer + Servo + Calibration + Fault Injection */}
            <div className="space-y-4 lg:col-span-4">
              <FingerVisualizer
                angle={latest?.angle ?? 0}
                target={latest?.target ?? targetAngle}
                servo={latest?.servo ?? 0}
                estop={isEstop}
              />

              {/* Servo Assistance Controls */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3.5 backdrop-blur-sm">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Micro Servo Control
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400">
                    Mode: <strong className="text-zinc-100">{servoMode.toUpperCase()}</strong>
                  </span>
                </div>

                <div className="mb-3 grid grid-cols-3 gap-1.5">
                  {(['off', 'manual', 'assist'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => handleModeChange(m)}
                      disabled={connectionMode === 'disconnected'}
                      className={`rounded-lg border py-1.5 text-xs font-semibold uppercase transition disabled:opacity-40 ${
                        servoMode === m
                          ? 'border-zinc-500 bg-zinc-700 text-white'
                          : 'border-zinc-700 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="text-zinc-300">Target Angle</span>
                  <span className="font-mono font-bold text-zinc-100">{targetAngle}°</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={targetAngle}
                  onChange={(e) => handleTargetChange(Number(e.target.value))}
                  disabled={connectionMode === 'disconnected' || isEstop}
                  className="mb-2.5 w-full accent-zinc-300 disabled:opacity-40"
                />

                <div className="flex flex-wrap gap-1.5">
                  {[0, 30, 45, 60, 90].map((deg) => (
                    <button
                      key={deg}
                      onClick={() => handleTargetChange(deg)}
                      disabled={connectionMode === 'disconnected' || isEstop}
                      className="flex-1 rounded border border-zinc-700 bg-zinc-950 py-1 font-mono text-xs text-zinc-300 transition hover:border-zinc-500 hover:text-white disabled:opacity-40"
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>

              {/* Calibration Card */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3.5 backdrop-blur-sm">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Flex Sensor Calibration
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400">
                    Max: {maxCalAngle}°
                  </span>
                </div>

                <div className="mb-2.5 flex items-center gap-2 text-xs">
                  <label className="text-zinc-400">Max Flex (°):</label>
                  <input
                    type="number"
                    min={30}
                    max={120}
                    value={maxCalAngle}
                    onChange={(e) => setMaxCalAngle(Number(e.target.value) || 90)}
                    className="w-20 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-100"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={handleCalMin}
                    disabled={connectionMode === 'disconnected'}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-white disabled:opacity-40"
                  >
                    Set 0° (Flat)
                  </button>
                  <button
                    onClick={handleCalMax}
                    disabled={connectionMode === 'disconnected'}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-white disabled:opacity-40"
                  >
                    Set {maxCalAngle}° (Flex)
                  </button>
                </div>
                <button
                  onClick={handleCalReset}
                  disabled={connectionMode === 'disconnected'}
                  className="mt-2 w-full rounded-lg border border-zinc-800 bg-zinc-950/80 py-1 text-[11px] text-zinc-400 transition hover:text-zinc-200 disabled:opacity-40"
                >
                  Reset Calibration Defaults
                </button>
              </div>

              {/* Diagnostics & Simulator Fault Injection */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/85 p-3.5 backdrop-blur-sm">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Anomaly Thresholds & Fault Injection
                </div>

                <div className="mb-3 flex items-center justify-between text-xs">
                  <span className="text-zinc-400">Spike Alert |raw - filt| ≥</span>
                  <input
                    type="number"
                    min={20}
                    max={1000}
                    step={10}
                    value={spikeDeltaAdc}
                    onChange={(e) => setSpikeDeltaAdc(Math.max(20, Number(e.target.value) || 120))}
                    className="w-20 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-100"
                  />
                </div>

                <div className="space-y-1.5 text-xs">
                  {(
                    [
                      ['injectNoiseSpikes', 'Inject Noise Spikes (EMI)'],
                      ['injectCableLag', 'Inject Cable Lag (200ms drops)'],
                      ['injectDrift', 'Inject Baseline Drift'],
                      ['injectLooseWire', 'Simulate Loose Wire (0/4095 rail)'],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className={`flex cursor-pointer items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 ${
                        connectionMode !== 'simulator' ? 'opacity-50' : ''
                      }`}
                    >
                      <span className="text-zinc-300">{label}</span>
                      <input
                        type="checkbox"
                        disabled={connectionMode !== 'simulator'}
                        checked={faults[key]}
                        onChange={(e) => setFaults((f) => ({ ...f, [key]: e.target.checked }))}
                        className="accent-zinc-300"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export default App;
