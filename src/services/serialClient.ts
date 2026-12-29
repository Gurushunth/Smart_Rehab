import {
  getWebSerial,
  type SerialCommand,
  type TelemetryPacket,
  type WebSerialPort,
} from '../types/telemetry';

export interface SerialCallbacks {
  onPacket: (packet: TelemetryPacket, rawLine: string) => void;
  onMalformedLine: (line: string, reason: string) => void;
  onDisconnect: (reason?: string) => void;
  onRawTx?: (line: string) => void;
}

export function parseTelemetryLine(line: string): TelemetryPacket | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null;
  }
  const parsed = JSON.parse(trimmed) as Record<string, unknown>;
  const t = Number(parsed.t);
  const raw = Number(parsed.raw);
  const filt = Number(parsed.filt);
  const angle = Number(parsed.angle);
  const target = Number(parsed.target);
  const servo = Number(parsed.servo);
  const estopRaw = Number(parsed.estop);

  if (
    !Number.isFinite(t) ||
    !Number.isFinite(raw) ||
    !Number.isFinite(filt) ||
    !Number.isFinite(angle) ||
    !Number.isFinite(target) ||
    !Number.isFinite(servo) ||
    (estopRaw !== 0 && estopRaw !== 1)
  ) {
    return null;
  }

  return {
    t,
    raw,
    filt,
    angle,
    target,
    servo,
    estop: estopRaw,
  };
}

export class WebSerialClient {
  private port: WebSerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private keepReading = false;
  private readLoopPromise: Promise<void> | null = null;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  get isConnected(): boolean {
    return this.port !== null && this.keepReading;
  }

  async connect(baudRate: number, callbacks: SerialCallbacks): Promise<{ usbInfo: string }> {
    const serial = getWebSerial();
    if (!serial) {
      throw new Error(
        'Web Serial API is unavailable. Use Chrome or Edge over localhost/HTTPS.'
      );
    }

    const port = await serial.requestPort();
    await port.open({ baudRate });

    this.port = port;
    this.keepReading = true;

    if (port.writable) {
      this.writer = port.writable.getWriter();
    }

    const info = port.getInfo();
    const vid = info.usbVendorId ? `0x${info.usbVendorId.toString(16).toUpperCase()}` : 'N/A';
    const pid = info.usbProductId ? `0x${info.usbProductId.toString(16).toUpperCase()}` : 'N/A';

    this.readLoopPromise = this.runReadLoop(port, callbacks);

    return { usbInfo: `VID:${vid} PID:${pid}` };
  }

  private async runReadLoop(port: WebSerialPort, callbacks: SerialCallbacks): Promise<void> {
    if (!port.readable) {
      callbacks.onDisconnect('Serial port is not readable.');
      return;
    }

    let buffer = '';
    try {
      this.reader = port.readable.getReader();
      while (this.keepReading) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (!value) continue;

        buffer += this.decoder.decode(value, { stream: true });
        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
          buffer = buffer.slice(newlineIdx + 1);

          if (line.trim().length > 0) {
            try {
              const pkt = parseTelemetryLine(line);
              if (pkt) {
                callbacks.onPacket(pkt, line);
              } else {
                callbacks.onMalformedLine(line, 'Missing or invalid telemetry fields');
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'JSON parse error';
              callbacks.onMalformedLine(line, msg);
            }
          }
          newlineIdx = buffer.indexOf('\n');
        }
      }
    } catch (err) {
      if (this.keepReading) {
        const msg = err instanceof Error ? err.message : 'Serial read error';
        callbacks.onDisconnect(msg);
      }
    } finally {
      try {
        this.reader?.releaseLock();
      } catch {
        // Ignore lock release errors during teardown
      }
      this.reader = null;
    }
  }

  async sendCommand(command: SerialCommand, onRawTx?: (line: string) => void): Promise<void> {
    if (!this.writer) {
      throw new Error('Serial port is not writable.');
    }
    const line = `${JSON.stringify(command)}\n`;
    await this.writer.write(this.encoder.encode(line));
    onRawTx?.(line.trim());
  }

  async disconnect(): Promise<void> {
    this.keepReading = false;
    try {
      await this.reader?.cancel();
    } catch {
      // Ignore cancel errors
    }
    if (this.readLoopPromise) {
      await this.readLoopPromise.catch(() => undefined);
      this.readLoopPromise = null;
    }
    try {
      this.writer?.releaseLock();
    } catch {
      // Ignore release errors
    }
    this.writer = null;
    try {
      await this.port?.close();
    } catch {
      // Ignore close errors
    }
    this.port = null;
  }
}
