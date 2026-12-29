# Smart Rehabilitation Glove — Offline Hardware Diagnostics

A local-first bench prototype for a **single-finger smart rehabilitation glove**. It pairs a Vite, React and TypeScript diagnostics dashboard with ESP32/Arduino firmware and can display synthetic telemetry or data over USB Web Serial (`115200` baud). It is not clinically validated and is not for patient use.

## Features
- **Real-Time Dual-Pane Oscilloscope (HTML5 Canvas 2D):**
  - Top pane: Raw ADC vs. Filtered ADC with automatic spike markers.
  - Bottom pane: Finger flexion angle (`°`), Target angle (`°`), Servo position (`°`), and shaded E-STOP intervals.
  - Interactive hover crosshair, `5s / 10s / 20s / 30s` timebase, Pause/Resume, and Auto-Scale or Fixed (`0–4095` / `0–1023`) modes.
- **Hardware Issue Discovery & Anomaly Logger:**
  - Computes live **RMS Noise**, **Peak-to-Peak Jitter**, **10s Baseline Drift**, and **Link Rate (Hz)** / **Packet Lag**.
  - Logs `NOISE_SPIKE`, `ADC_SATURATION` (loose wire / short), `PACKET_LAG` (USB cable wiggle / blocking delay), `MALFORMED_LINE`, and `ESTOP` transitions.
  - One-click **Export CSV** (telemetry) and **Export Log JSON** (anomalies).
- **Built-In Hardware Simulator:**
  - Toggle **Simulate Hardware** to stream synthetic 20 Hz telemetry with optional fault injection (EMI spikes, 200 ms cable lag, baseline drift, loose wire rail hits).
- **Servo & Calibration Controls:**
  - The top-bar **E-STOP** sends a command to the firmware; when received, the firmware detaches the servo output. The software command requires an active serial connection, and the prototype has not been validated as a patient-safety system.
  - Servo modes: `OFF`, `MANUAL`, `ASSIST`.
  - Two-point angle calibration (`Set 0° (Flat)` and `Set Max Flex`).

## Quick Start
```bash
npm install
npm run dev
```
Open `http://localhost:5173` in **Google Chrome** or **Microsoft Edge** (required for `navigator.serial` Web Serial API).

The built-in simulator works without a connected glove. To read actual hardware telemetry, connect a supported board over USB and use Chrome or Edge. After dependencies are installed, the app and simulator run locally without a network connection.

For a production offline bundle:
```bash
npm run build
npm run preview
```

## Firmware & Wiring (`firmware/smart_rehab_glove/smart_rehab_glove.ino`)
- **ESP32:** Install `ESP32Servo` in Arduino IDE Library Manager.
  - Flex Sensor Voltage Divider → `GPIO 34` (with 10 kΩ–47 kΩ pull-down resistor)
  - Micro Servo Signal → `GPIO 18` (**power servo from an external 5V supply with common GND**, not the 3.3V pin!)
  - Optional Hardware E-STOP Button → `GPIO 27` to `GND` (`INPUT_PULLUP`)
- **Arduino Uno / Nano:** Uses built-in `Servo.h`.
  - Flex Sensor Voltage Divider → `A0`
  - Micro Servo Signal → `D9`
  - Optional Hardware E-STOP Button → `D2` to `GND`
