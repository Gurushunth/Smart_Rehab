import type {
  SerialCommand,
  ServoMode,
  SimulatorFaultConfig,
  TelemetryPacket,
} from '../types/telemetry';

export class HardwareSimulator {
  private timerId: number | null = null;
  private startTime = 0;
  private tickCount = 0;

  // Simulated hardware state
  private adcMin = 1150;
  private adcMax = 2950;
  private maxAngle = 90;
  private angle = 18;
  private target = 45;
  private servo = 18;
  private mode: ServoMode = 'assist';
  private estop: 0 | 1 = 0;
  private filtAdc = 1510;
  private driftOffset = 0;
  private lagSkipTicks = 0;

  private faults: SimulatorFaultConfig = {
    enabled: false,
    injectNoiseSpikes: false,
    injectCableLag: false,
    injectDrift: false,
    injectLooseWire: false,
  };

  setFaults(next: SimulatorFaultConfig): void {
    this.faults = { ...next };
  }

  start(
    onPacket: (pkt: TelemetryPacket, rawLine: string) => void,
    onRawTx?: (line: string) => void
  ): void {
    this.stop();
    this.startTime = performance.now();
    this.tickCount = 0;
    this.driftOffset = 0;
    this.lagSkipTicks = 0;

    onRawTx?.('[SIM] Virtual ESP32 started @ 20 Hz (50 ms)');

    this.timerId = window.setInterval(() => {
      this.tickCount += 1;

      // Simulate USB cable lag / dropped packets (skip 3-6 ticks = 150-300ms gap)
      if (this.faults.injectCableLag) {
        if (this.lagSkipTicks > 0) {
          this.lagSkipTicks -= 1;
          return;
        }
        if (this.tickCount % 55 === 0) {
          this.lagSkipTicks = 4; // 200ms stall
          return;
        }
      }

      const elapsedMs = Math.round(performance.now() - this.startTime);
      const tSec = elapsedMs / 1000;

      // Finger biomechanics: natural oscillation + servo assist pull
      const naturalWave = 25 + 18 * Math.sin(tSec * 1.1) + 4 * Math.sin(tSec * 3.2);

      if (this.estop === 0) {
        if (this.mode === 'assist') {
          // Servo smoothly assists finger toward target
          const diff = this.target - this.servo;
          const step = Math.max(-2.4, Math.min(2.4, diff * 0.22));
          this.servo = clamp(this.servo + step, 0, 110);
          // Finger follows servo + slight voluntary effort
          this.angle = clamp(this.servo * 0.85 + naturalWave * 0.15, 0, 110);
        } else if (this.mode === 'manual') {
          const diff = this.target - this.servo;
          const step = Math.max(-3.0, Math.min(3.0, diff * 0.3));
          this.servo = clamp(this.servo + step, 0, 110);
          this.angle = clamp(naturalWave, 0, 110);
        } else {
          // 'off' - finger moves freely, servo coasts
          this.angle = clamp(naturalWave, 0, 110);
        }
      } else {
        // E-STOP active: servo holds/detaches, finger slowly relaxes
        this.angle = clamp(this.angle + (12 - this.angle) * 0.05, 0, 110);
      }

      // Map angle -> ideal ADC
      const norm = clamp(this.angle / this.maxAngle, 0, 1.15);
      let idealAdc = this.adcMin + norm * (this.adcMax - this.adcMin);

      // Optional baseline drift
      if (this.faults.injectDrift) {
        this.driftOffset += 1.4;
        if (this.driftOffset > 450) this.driftOffset = 0;
        idealAdc += this.driftOffset;
      } else {
        this.driftOffset *= 0.92;
      }

      // Gaussian-like baseline ADC noise (±10 counts)
      const baseNoise = (Math.random() - 0.5) * 18 + (Math.random() - 0.5) * 8;
      let rawAdc = Math.round(idealAdc + baseNoise);

      // Optional injected noise spikes
      if (this.faults.injectNoiseSpikes && this.tickCount % 23 === 0) {
        rawAdc += (Math.random() > 0.5 ? 1 : -1) * (240 + Math.round(Math.random() * 280));
      }

      // Optional loose breadboard wire (rail saturation 0 or 4095)
      if (this.faults.injectLooseWire && this.tickCount % 41 === 0) {
        rawAdc = Math.random() > 0.5 ? 4095 : 0;
      }

      rawAdc = Math.round(clamp(rawAdc, 0, 4095));

      // EMA filter (alpha = 0.22) matching firmware
      this.filtAdc = Math.round(this.filtAdc * 0.78 + rawAdc * 0.22);

      // Recompute reported angle from filtered ADC
      const reportedAngle = Number(
        clamp(((this.filtAdc - this.adcMin) / (this.adcMax - this.adcMin)) * this.maxAngle, -5, 120).toFixed(1)
      );

      const pkt: TelemetryPacket = {
        t: elapsedMs,
        raw: rawAdc,
        filt: this.filtAdc,
        angle: reportedAngle,
        target: Math.round(this.target),
        servo: Math.round(this.servo),
        estop: this.estop,
      };

      onPacket(pkt, JSON.stringify(pkt));
    }, 50);
  }

  handleCommand(cmd: SerialCommand): string {
    switch (cmd.cmd) {
      case 'target':
        this.target = clamp(cmd.val, 0, 110);
        return `[SIM] Target set to ${this.target}°`;
      case 'mode':
        this.mode = cmd.val;
        return `[SIM] Servo mode -> ${this.mode.toUpperCase()}`;
      case 'estop':
        this.estop = cmd.val;
        return cmd.val === 1 ? '[SIM] E-STOP ENGAGED' : '[SIM] E-STOP CLEARED';
      case 'cal_min':
        this.adcMin = Math.max(50, this.filtAdc);
        return `[SIM] Calibrated 0° = ${this.adcMin} ADC`;
      case 'cal_max':
        this.adcMax = Math.max(this.adcMin + 100, this.filtAdc);
        this.maxAngle = clamp(cmd.val, 30, 120);
        return `[SIM] Calibrated ${this.maxAngle}° = ${this.adcMax} ADC`;
      case 'cal_reset':
        this.adcMin = 1150;
        this.adcMax = 2950;
        this.maxAngle = 90;
        return '[SIM] Calibration reset to defaults';
      case 'ping':
        return '[SIM] PONG';
    }
  }

  stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
