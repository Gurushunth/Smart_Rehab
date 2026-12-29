export type ServoMode = 'off' | 'manual' | 'assist';

export interface TelemetryPacket {
  t: number;       // MCU millis()
  raw: number;     // Raw ADC reading
  filt: number;    // Filtered ADC reading
  angle: number;   // Mapped finger angle (deg)
  target: number;  // Target angle (deg)
  servo: number;   // Current servo angle (deg)
  estop: 0 | 1;    // Emergency stop status
}

export interface TelemetrySample extends TelemetryPacket {
  hostTs: number;   // Host epoch ms (Date.now())
  dtMs: number;     // Host inter-packet interval in ms
  mcuDtMs: number;  // MCU t delta in ms
}

export type SerialCommand =
  | { cmd: 'target'; val: number }
  | { cmd: 'mode'; val: ServoMode }
  | { cmd: 'estop'; val: 0 | 1 }
  | { cmd: 'cal_min' }
  | { cmd: 'cal_max'; val: number }
  | { cmd: 'cal_reset' }
  | { cmd: 'ping' };

export type AnomalySeverity = 'info' | 'warn' | 'critical';

export type AnomalyKind =
  | 'NOISE_SPIKE'
  | 'ADC_SATURATION'
  | 'PACKET_LAG'
  | 'MALFORMED_LINE'
  | 'ESTOP_TRIGGERED'
  | 'ESTOP_CLEARED'
  | 'CALIBRATION_EVENT'
  | 'LINK_EVENT';

export interface AnomalyEntry {
  id: string;
  hostTs: number;
  mcuT: number | null;
  kind: AnomalyKind;
  severity: AnomalySeverity;
  message: string;
  value?: string;
}

export interface SignalMetrics {
  rmsNoiseAdc: number;
  peakToPeakJitterAdc: number;
  driftAdc: number;
  packetRateHz: number;
  avgDtMs: number;
  maxDtMs: number;
  droppedPacketsEst: number;
  totalPackets: number;
  malformedLines: number;
}

export interface SimulatorFaultConfig {
  enabled: boolean;
  injectNoiseSpikes: boolean;
  injectCableLag: boolean;
  injectDrift: boolean;
  injectLooseWire: boolean;
}

export interface DiagnosticsThresholds {
  adcMax: number;          // 4095 for ESP32 (12-bit), 1023 for Arduino Uno (10-bit)
  spikeDeltaAdc: number;   // |raw - filt| threshold
  lagMs: number;           // inter-packet gap threshold
}

// Minimal Web Serial API type declarations for strict offline TypeScript
export interface SerialPortFilter {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface SerialOptions {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  bufferSize?: number;
  flowControl?: 'none' | 'hardware';
}

export interface WebSerialPort {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: SerialOptions): Promise<void>;
  close(): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}

export interface WebSerial {
  requestPort(options?: { filters?: SerialPortFilter[] }): Promise<WebSerialPort>;
  getPorts(): Promise<WebSerialPort[]>;
}

export function getWebSerial(): WebSerial | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { serial?: WebSerial };
  return nav.serial ?? null;
}
