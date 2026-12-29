import type {
  AnomalyEntry,
  AnomalyKind,
  AnomalySeverity,
  DiagnosticsThresholds,
  SignalMetrics,
  TelemetrySample,
} from '../types/telemetry';

export function computeSignalMetrics(
  samples: TelemetrySample[],
  malformedLines: number
): SignalMetrics {
  const totalPackets = samples.length;
  if (totalPackets === 0) {
    return {
      rmsNoiseAdc: 0,
      peakToPeakJitterAdc: 0,
      driftAdc: 0,
      packetRateHz: 0,
      avgDtMs: 0,
      maxDtMs: 0,
      droppedPacketsEst: 0,
      totalPackets: 0,
      malformedLines,
    };
  }

  // Sliding window of last 40 samples (~2 seconds at 20 Hz) for live noise/rate
  const recent = samples.slice(-40);
  let sumSqDiff = 0;
  let minResidual = Infinity;
  let maxResidual = -Infinity;
  let sumDt = 0;
  let validDtCount = 0;
  let maxDtMs = 0;
  let droppedPacketsEst = 0;

  for (const s of recent) {
    const res = s.raw - s.filt;
    sumSqDiff += res * res;
    if (res < minResidual) minResidual = res;
    if (res > maxResidual) maxResidual = res;

    if (s.dtMs > 0 && s.dtMs < 5000) {
      sumDt += s.dtMs;
      validDtCount += 1;
      if (s.dtMs > maxDtMs) maxDtMs = s.dtMs;
      if (s.dtMs > 85) {
        droppedPacketsEst += Math.max(0, Math.round(s.dtMs / 50) - 1);
      }
    }
  }

  const rmsNoiseAdc = Math.sqrt(sumSqDiff / recent.length);
  const peakToPeakJitterAdc =
    Number.isFinite(minResidual) && Number.isFinite(maxResidual)
      ? maxResidual - minResidual
      : 0;

  const avgDtMs = validDtCount > 0 ? sumDt / validDtCount : 50;
  const packetRateHz = avgDtMs > 0 ? 1000 / avgDtMs : 0;

  // Baseline drift: compare mean of older 40 samples vs recent 40 samples (over last ~10s)
  let driftAdc = 0;
  if (samples.length >= 60) {
    const windowLong = samples.slice(-200);
    const half = Math.floor(windowLong.length / 2);
    const earlyMean =
      windowLong.slice(0, half).reduce((acc, s) => acc + s.filt, 0) / half;
    const lateMean =
      windowLong.slice(half).reduce((acc, s) => acc + s.filt, 0) /
      (windowLong.length - half);
    driftAdc = lateMean - earlyMean;
  }

  return {
    rmsNoiseAdc: Number(rmsNoiseAdc.toFixed(1)),
    peakToPeakJitterAdc: Math.round(peakToPeakJitterAdc),
    driftAdc: Number(driftAdc.toFixed(1)),
    packetRateHz: Number(packetRateHz.toFixed(1)),
    avgDtMs: Number(avgDtMs.toFixed(1)),
    maxDtMs: Math.round(maxDtMs),
    droppedPacketsEst,
    totalPackets,
    malformedLines,
  };
}

export function detectSampleAnomalies(
  sample: TelemetrySample,
  prevSample: TelemetrySample | null,
  thresholds: DiagnosticsThresholds
): Array<{
  kind: AnomalyKind;
  severity: AnomalySeverity;
  message: string;
  value?: string;
}> {
  const events: Array<{
    kind: AnomalyKind;
    severity: AnomalySeverity;
    message: string;
    value?: string;
  }> = [];

  const residual = Math.abs(sample.raw - sample.filt);
  if (residual >= thresholds.spikeDeltaAdc) {
    events.push({
      kind: 'NOISE_SPIKE',
      severity: residual >= thresholds.spikeDeltaAdc * 2 ? 'critical' : 'warn',
      message: `Raw ADC spike detected (|raw - filt| = ${residual} counts)`,
      value: `raw=${sample.raw}, filt=${sample.filt}`,
    });
  }

  if (sample.raw <= 10 || sample.raw >= thresholds.adcMax - 10) {
    events.push({
      kind: 'ADC_SATURATION',
      severity: 'critical',
      message:
        sample.raw <= 10
          ? 'ADC near 0 (possible GND short or open flex sensor)'
          : `ADC saturated near ${thresholds.adcMax} (possible VCC short or open circuit)`,
      value: `raw=${sample.raw}`,
    });
  }

  if (prevSample && sample.dtMs > thresholds.lagMs) {
    events.push({
      kind: 'PACKET_LAG',
      severity: sample.dtMs > thresholds.lagMs * 2 ? 'critical' : 'warn',
      message: `Serial frame delay / cable lag (${Math.round(sample.dtMs)} ms gap vs 50 ms target)`,
      value: `dt=${Math.round(sample.dtMs)}ms`,
    });
  }

  if (prevSample && prevSample.estop !== sample.estop) {
    if (sample.estop === 1) {
      events.push({
        kind: 'ESTOP_TRIGGERED',
        severity: 'critical',
        message: 'Emergency Stop (E-STOP) engaged — servo motion halted',
      });
    } else {
      events.push({
        kind: 'ESTOP_CLEARED',
        severity: 'info',
        message: 'Emergency Stop cleared — servo ready',
      });
    }
  }

  return events;
}

export function createAnomalyEntry(
  kind: AnomalyKind,
  severity: AnomalySeverity,
  message: string,
  mcuT: number | null,
  value?: string
): AnomalyEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    hostTs: Date.now(),
    mcuT,
    kind,
    severity,
    message,
    value,
  };
}

export function exportTelemetryCsv(samples: TelemetrySample[]): void {
  const header = 'hostTs,mcu_t,raw,filt,angle,target,servo,estop,dtMs,mcuDtMs\n';
  const rows = samples
    .map(
      (s) =>
        `${s.hostTs},${s.t},${s.raw},${s.filt},${s.angle},${s.target},${s.servo},${s.estop},${s.dtMs.toFixed(1)},${s.mcuDtMs}`
    )
    .join('\n');
  downloadTextFile(
    `rehab_glove_telemetry_${formatTimestampForFile()}.csv`,
    header + rows,
    'text/csv;charset=utf-8'
  );
}

export function exportAnomaliesJson(anomalies: AnomalyEntry[]): void {
  downloadTextFile(
    `rehab_glove_anomalies_${formatTimestampForFile()}.json`,
    JSON.stringify(anomalies, null, 2),
    'application/json;charset=utf-8'
  );
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatTimestampForFile(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
