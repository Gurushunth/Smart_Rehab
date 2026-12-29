/*
 * Smart Rehabilitation Glove — Single-Finger Bench Diagnostics Firmware
 * Compatible with ESP32 (12-bit ADC, ESP32Servo) and Arduino Uno/Nano (10-bit ADC, Servo).
 *
 * Serial Protocol: 115200 baud, newline-delimited JSON
 * Telemetry (20 Hz / 50 ms):
 *   {"t":12540,"raw":1842,"filt":1835,"angle":38.4,"target":45,"servo":42,"estop":0}
 *
 * Commands (Web App -> MCU):
 *   {"cmd":"target","val":45}
 *   {"cmd":"mode","val":"assist"}   // "off" | "manual" | "assist"
 *   {"cmd":"estop","val":1}         // 1 = engage, 0 = clear
 *   {"cmd":"cal_min"}
 *   {"cmd":"cal_max","val":90}
 *   {"cmd":"cal_reset"}
 */

#if defined(ESP32)
  #include <ESP32Servo.h>
  const int FLEX_PIN = 34;       // ADC1 pin (safe with WiFi/Serial)
  const int SERVO_PIN = 18;      // PWM-capable GPIO
  const int ESTOP_BTN_PIN = 27;  // Optional physical E-STOP button (active LOW)
  const int ADC_MAX = 4095;
  int calAdcMin = 1150;
  int calAdcMax = 2950;
#else
  #include <Servo.h>
  const int FLEX_PIN = A0;
  const int SERVO_PIN = 9;
  const int ESTOP_BTN_PIN = 2;   // Optional physical E-STOP button (active LOW)
  const int ADC_MAX = 1023;
  int calAdcMin = 280;
  int calAdcMax = 740;
#endif

// ---- Configuration ----
const unsigned long TELEMETRY_INTERVAL_MS = 50; // 20 Hz
const float EMA_ALPHA = 0.22f;                  // Smoothing factor (0.0 - 1.0)
const int SERVO_MIN_DEG = 0;
const int SERVO_MAX_DEG = 110;
const int SERVO_SLEW_PER_TICK = 3;              // Max degrees per 50 ms tick for safety

enum ServoMode {
  MODE_OFF = 0,
  MODE_MANUAL = 1,
  MODE_ASSIST = 2
};

Servo fingerServo;
bool servoAttached = false;

// ---- Runtime State ----
unsigned long lastTickMs = 0;
float filtAdc = 0.0f;
bool filtInitialized = false;

float calMaxAngle = 90.0f;
int targetAngle = 45;
int currentServoAngle = 0;
ServoMode servoMode = MODE_ASSIST;
bool estopActive = false;

String rxBuffer = "";

void attachServoIfNeeded() {
  if (!servoAttached) {
    fingerServo.attach(SERVO_PIN);
    servoAttached = true;
  }
}

void detachServoIfNeeded() {
  if (servoAttached) {
    fingerServo.detach();
    servoAttached = false;
  }
}

float mapAdcToAngle(float adcVal) {
  float span = (float)(calAdcMax - calAdcMin);
  if (span < 20.0f) span = 20.0f;
  float deg = ((adcVal - (float)calAdcMin) / span) * calMaxAngle;
  if (deg < -5.0f) deg = -5.0f;
  if (deg > 120.0f) deg = 120.0f;
  return deg;
}

int clampInt(int v, int lo, int hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

// Lightweight JSON value extractor (avoids external ArduinoJson dependency)
bool extractIntField(const String& json, const char* key, int& outVal) {
  String pattern = String("\"") + key + "\":";
  int idx = json.indexOf(pattern);
  if (idx < 0) return false;
  int start = idx + pattern.length();
  while (start < (int)json.length() && json[start] == ' ') start++;
  outVal = json.substring(start).toInt();
  return true;
}

bool extractStringField(const String& json, const char* key, String& outVal) {
  String pattern = String("\"") + key + "\":\"";
  int idx = json.indexOf(pattern);
  if (idx < 0) return false;
  int start = idx + pattern.length();
  int end = json.indexOf('"', start);
  if (end < 0) return false;
  outVal = json.substring(start, end);
  return true;
}

void handleCommand(const String& line) {
  String cmd;
  if (!extractStringField(line, "cmd", cmd)) return;

  if (cmd == "estop") {
    int val = 1;
    if (extractIntField(line, "val", val)) {
      estopActive = (val != 0);
      if (estopActive) {
        detachServoIfNeeded();
      }
    }
  } else if (cmd == "target") {
    int val = targetAngle;
    if (extractIntField(line, "val", val)) {
      targetAngle = clampInt(val, SERVO_MIN_DEG, SERVO_MAX_DEG);
    }
  } else if (cmd == "mode") {
    String modeStr;
    if (extractStringField(line, "val", modeStr)) {
      if (modeStr == "off") {
        servoMode = MODE_OFF;
        detachServoIfNeeded();
      } else if (modeStr == "manual") {
        servoMode = MODE_MANUAL;
      } else if (modeStr == "assist") {
        servoMode = MODE_ASSIST;
      }
    }
  } else if (cmd == "cal_min") {
    calAdcMin = clampInt((int)filtAdc, 10, ADC_MAX - 100);
  } else if (cmd == "cal_max") {
    int val = 90;
    if (extractIntField(line, "val", val)) {
      calMaxAngle = (float)clampInt(val, 30, 120);
    }
    calAdcMax = clampInt((int)filtAdc, calAdcMin + 50, ADC_MAX);
  } else if (cmd == "cal_reset") {
    #if defined(ESP32)
      calAdcMin = 1150;
      calAdcMax = 2950;
    #else
      calAdcMin = 280;
      calAdcMax = 740;
    #endif
    calMaxAngle = 90.0f;
  }
}

void pollSerialCommands() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n') {
      rxBuffer.trim();
      if (rxBuffer.length() > 0) {
        handleCommand(rxBuffer);
      }
      rxBuffer = "";
    } else if (c != '\r') {
      if (rxBuffer.length() < 192) {
        rxBuffer += c;
      } else {
        rxBuffer = ""; // Prevent overflow on malformed stream
      }
    }
  }
}

void updateServoSafe(float fingerAngleDeg) {
  if (estopActive || servoMode == MODE_OFF) {
    detachServoIfNeeded();
    return;
  }

  attachServoIfNeeded();

  int desired = targetAngle;
  if (servoMode == MODE_ASSIST) {
    // Assistive mode: gently pull toward target without exceeding target
    if (fingerAngleDeg < (float)targetAngle - 2.0f) {
      desired = targetAngle;
    } else {
      desired = clampInt((int)fingerAngleDeg, SERVO_MIN_DEG, SERVO_MAX_DEG);
    }
  }

  // Slew-rate limit to avoid sudden mechanical jerks
  int diff = desired - currentServoAngle;
  if (diff > SERVO_SLEW_PER_TICK) diff = SERVO_SLEW_PER_TICK;
  if (diff < -SERVO_SLEW_PER_TICK) diff = -SERVO_SLEW_PER_TICK;

  currentServoAngle = clampInt(currentServoAngle + diff, SERVO_MIN_DEG, SERVO_MAX_DEG);
  fingerServo.write(currentServoAngle);
}

void setup() {
  Serial.begin(115200);
  pinMode(ESTOP_BTN_PIN, INPUT_PULLUP);

  #if defined(ESP32)
    analogReadResolution(12);
    analogSetAttenuation(ADC_11db); // Full 0 - 3.3V range
  #endif

  delay(200);
  int initialRaw = analogRead(FLEX_PIN);
  filtAdc = (float)initialRaw;
  filtInitialized = true;
}

void loop() {
  pollSerialCommands();

  // Hardware E-STOP button check (active LOW)
  if (digitalRead(ESTOP_BTN_PIN) == LOW) {
    estopActive = true;
    detachServoIfNeeded();
  }

  unsigned long now = millis();
  if (now - lastTickMs >= TELEMETRY_INTERVAL_MS) {
    lastTickMs = now;

    int rawAdc = analogRead(FLEX_PIN);
    if (!filtInitialized) {
      filtAdc = (float)rawAdc;
      filtInitialized = true;
    } else {
      filtAdc = (1.0f - EMA_ALPHA) * filtAdc + EMA_ALPHA * (float)rawAdc;
    }

    float angleDeg = mapAdcToAngle(filtAdc);
    updateServoSafe(angleDeg);

    // Format angle with 1 decimal place
    char angleBuf[12];
    dtostrf(angleDeg, 1, 1, angleBuf);

    char txBuf[128];
    snprintf(
      txBuf,
      sizeof(txBuf),
      "{\"t\":%lu,\"raw\":%d,\"filt\":%d,\"angle\":%s,\"target\":%d,\"servo\":%d,\"estop\":%d}",
      now,
      rawAdc,
      (int)(filtAdc + 0.5f),
      angleBuf,
      targetAngle,
      currentServoAngle,
      estopActive ? 1 : 0
    );
    Serial.println(txBuf);
  }
}
