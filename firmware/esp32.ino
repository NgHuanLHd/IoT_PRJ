#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <SPI.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>
#include <ESP32Servo.h>
#include <MFRC522.h>
#include <esp_task_wdt.h>
#include <ctype.h>
#include "secrets.h"

#ifndef DEFAULT_DEVICE_ID
#define DEFAULT_DEVICE_ID "esp32-01"
#endif

// ===================== FEATURE FLAGS =====================
// 0 = tuong thich truc tiep voi Backend (xac thuc o tang MQTT TLS + API Key, neu lenh co gui kem "token" thi van kiem tra)
// 1 = bat buoc moi lenh MQTT JSON phai kem truong "token" khop cfg.cmdToken
#define REQUIRE_CMD_TOKEN       0
#define TLS_VERIFY_CA           0
#define DOOR_AUTO_CLOSE_MS      5000UL
#define TELEMETRY_INTERVAL_MS   3000UL
#define DHT_SAMPLE_INTERVAL_MS  2000UL
#define LDR_SAMPLE_INTERVAL_MS  500UL
#define RFID_LOCKOUT_MS         15000UL

// ===================== PIN MAP =====================
#define PIN_DHT                 4
#define PIN_LDR_AO              34
#define PIN_RFID_SS             5
#define PIN_RFID_RST            27
#define PIN_SERVO               13

#define PIN_LED_OUTDOOR         26
#define PIN_LED_ROOM1           25
#define PIN_LED_ROOM2           33
#define PIN_LED_ROOM3           32

#define PIN_BTN_ROOM1           14
#define PIN_BTN_ROOM2           16
#define PIN_BTN_ROOM3           17
#define PIN_BTN_DOOR            15

#if TLS_VERIFY_CA
static const char* ROOT_CA_PEM = R"EOF(
-----BEGIN CERTIFICATE-----
PASTE_EMQX_CLOUD_CA_CERT_HERE
-----END CERTIFICATE-----
)EOF";
#endif

// ===================== MQTT TOPICS (smarthome/<deviceId>/<kind>) =====================
static const char* TOPIC_ROOT = "smarthome";
char tTelemetry[96]; // smarthome/<deviceId>/telemetry
char tState[96];     // smarthome/<deviceId>/state
char tStatus[96];    // smarthome/<deviceId>/status
char tCommand[96];   // smarthome/<deviceId>/command
char tAccess[96];    // smarthome/<deviceId>/access

// ===================== STRUCTS =====================
struct NetConfig {
  char deviceId[33];
  char ssid[33];
  char pass[65];
  char mqttHost[65];
  uint16_t mqttPort;
  char mqttUser[33];
  char mqttPass[65];
  char cmdToken[33];
  char portalPin[17];
};

struct SystemState {
  bool outdoor;
  bool outdoorAuto;
  bool room1;
  bool room2;
  bool room3;
  bool doorOpen;
  char mode[12];        // "home", "away", "manual", "auto"
  char activeScene[20]; // "none", "leave_home", "welcome_home", "night"
};

struct SensorValues {
  float temp;
  float hum;
  int lightPct;
  bool dhtOk;
};

struct DebouncedBtn {
  uint8_t pin;
  bool lastReading;
  bool stableState;
  unsigned long lastChangeMs;
};

// ===================== GLOBALS =====================
Preferences prefs;
DHT dht(PIN_DHT, DHT22);
LiquidCrystal_I2C lcd(0x27, 16, 2);
Servo servoDoor;
MFRC522 rfid(PIN_RFID_SS, PIN_RFID_RST);

WiFiClient plainClient;
WiFiClientSecure tlsClient;
PubSubClient mqtt;
WebServer portalServer(80);
DNSServer dnsServer;

NetConfig cfg;
SystemState sys = { false, true, false, false, false, false, "home", "none" };
SensorValues sens = { 0.0f, 0.0f, 50, false };

DebouncedBtn btnR1 = { PIN_BTN_ROOM1, HIGH, HIGH, 0 };
DebouncedBtn btnR2 = { PIN_BTN_ROOM2, HIGH, HIGH, 0 };
DebouncedBtn btnR3 = { PIN_BTN_ROOM3, HIGH, HIGH, 0 };

static const uint8_t MAX_CARDS = 10;
char authCards[MAX_CARDS][21];
uint8_t authCardCount = 0;

unsigned long lastDhtMs          = 0;
unsigned long lastLdrMs          = 0;
unsigned long lastPublishMs      = 0;
unsigned long lastLcdMs          = 0;
unsigned long lastRfidHealthMs   = 0;
unsigned long lastWifiTryMs      = 0;
unsigned long lastMqttTryMs      = 0;
unsigned long servoMoveMs        = 0;
unsigned long doorOpenedAtMs     = 0;
unsigned long rfidLockoutStartMs = 0;
unsigned long lcdHoldStartMs     = 0;
unsigned long lcdHoldDurMs       = 0;
unsigned long doorBtnPressMs     = 0;

uint32_t wifiBackoffMs  = 8000;
uint32_t mqttBackoffMs  = 2000;
uint8_t wifiFailCount   = 0;
uint8_t rfidFailStreak  = 0;
uint8_t dhtFailStreak   = 0;
uint8_t lcdPage         = 0;
bool servoAttached      = false;
bool portalActive       = false;
bool doorBtnDown        = false;
bool rfidLockedOut      = false;

char serialBuf[192];
size_t serialIdx = 0;

// ===================== FORWARD DECLARATIONS =====================
void publishState(const char* cmdId = nullptr);
void publishSensors();
void publishAccessEvent(const char* eventName, const char* detail);
bool evaluateAutoOutdoor(bool publishChange);
void configureMqttTransport();

// ===================== VALIDATION HELPERS =====================
bool isValidDeviceId(const char* s) {
  if (!s) return false;
  size_t len = strlen(s);
  if (len == 0 || len > 32) return false;
  for (size_t i = 0; i < len; i++) {
    char c = s[i];
    if (!isalnum((unsigned char)c) && c != '_' && c != '-') return false;
  }
  return true;
}

bool normalizeCardUid(const char* raw, char* out, size_t outSize) {
  if (!raw || outSize < 21) return false;
  while (*raw && isspace((unsigned char)*raw)) raw++;
  size_t len = strlen(raw);
  while (len > 0 && isspace((unsigned char)raw[len - 1])) len--;
  if (len < 4 || len > 20 || (len % 2) != 0) return false;

  for (size_t i = 0; i < len; i++) {
    if (!isxdigit((unsigned char)raw[i])) return false;
    out[i] = (char)toupper((unsigned char)raw[i]);
  }
  out[len] = '\0';
  return true;
}

bool parseBoolValue(JsonVariantConst v, bool& out) {
  if (v.is<bool>()) {
    out = v.as<bool>();
    return true;
  }
  if (v.is<int>()) {
    int n = v.as<int>();
    if (n == 1) { out = true; return true; }
    if (n == 0) { out = false; return true; }
    return false;
  }
  if (v.is<const char*>()) {
    const char* s = v.as<const char*>();
    if (strcasecmp(s, "ON") == 0 || strcasecmp(s, "OPEN") == 0 ||
        strcasecmp(s, "TRUE") == 0 || strcmp(s, "1") == 0) {
      out = true;
      return true;
    }
    if (strcasecmp(s, "OFF") == 0 || strcasecmp(s, "CLOSE") == 0 ||
        strcasecmp(s, "CLOSED") == 0 || strcasecmp(s, "FALSE") == 0 ||
        strcmp(s, "0") == 0) {
      out = false;
      return true;
    }
  }
  return false;
}

void buildMqttTopics() {
  snprintf(tTelemetry, sizeof(tTelemetry), "%s/%s/telemetry", TOPIC_ROOT, cfg.deviceId);
  snprintf(tState,     sizeof(tState),     "%s/%s/state",     TOPIC_ROOT, cfg.deviceId);
  snprintf(tStatus,    sizeof(tStatus),    "%s/%s/status",    TOPIC_ROOT, cfg.deviceId);
  snprintf(tCommand,   sizeof(tCommand),   "%s/%s/command",   TOPIC_ROOT, cfg.deviceId);
  snprintf(tAccess,    sizeof(tAccess),    "%s/%s/access",    TOPIC_ROOT, cfg.deviceId);
}

bool isTlsPort(uint16_t port) {
  return (port == 8883 || port == 8884);
}

// ===================== WATCHDOG =====================
void initWatchdog() {
  const uint32_t WDT_SEC = 25;
#if ESP_IDF_VERSION_MAJOR >= 5
  esp_task_wdt_config_t wdtCfg = {
    .timeout_ms = WDT_SEC * 1000,
    .idle_core_mask = 0,
    .trigger_panic = true
  };
  if (esp_task_wdt_reconfigure(&wdtCfg) != ESP_OK) esp_task_wdt_init(&wdtCfg);
#else
  esp_task_wdt_init(WDT_SEC, true);
#endif
  esp_task_wdt_add(NULL);
}

// ===================== LCD HELPERS (KHONG THUA KY TU & AN TOAN ROLLOVER) =====================
void lcdPrintRow(uint8_t row, const char* text) {
  char line[17];
  snprintf(line, sizeof(line), "%-16.16s", text);
  lcd.setCursor(0, row);
  lcd.print(line);
}

void showLcdNotice(const char* l0, const char* l1, unsigned long ms = 2200) {
  lcdPrintRow(0, l0);
  lcdPrintRow(1, l1);
  lcdHoldStartMs = millis();
  lcdHoldDurMs = ms;
}

// ===================== NVS STORAGE =====================
void loadConfig() {
  prefs.begin("net_cfg", true);
  strlcpy(cfg.deviceId,  prefs.getString("devid", DEFAULT_DEVICE_ID).c_str(), sizeof(cfg.deviceId));
  if (!isValidDeviceId(cfg.deviceId)) {
    strlcpy(cfg.deviceId, DEFAULT_DEVICE_ID, sizeof(cfg.deviceId));
  }
  strlcpy(cfg.ssid,      prefs.getString("ssid", DEFAULT_WIFI_SSID).c_str(), sizeof(cfg.ssid));
  strlcpy(cfg.pass,      prefs.getString("pass", DEFAULT_WIFI_PASS).c_str(), sizeof(cfg.pass));
  strlcpy(cfg.mqttHost,  prefs.getString("mhost", DEFAULT_MQTT_HOST).c_str(), sizeof(cfg.mqttHost));
  cfg.mqttPort = prefs.getUShort("mport", DEFAULT_MQTT_PORT);
  strlcpy(cfg.mqttUser,  prefs.getString("muser", DEFAULT_MQTT_USER).c_str(), sizeof(cfg.mqttUser));
  strlcpy(cfg.mqttPass,  prefs.getString("mpass", DEFAULT_MQTT_PASS).c_str(), sizeof(cfg.mqttPass));
  strlcpy(cfg.cmdToken,  prefs.getString("token", DEFAULT_CMD_TOKEN).c_str(), sizeof(cfg.cmdToken));
  strlcpy(cfg.portalPin, prefs.getString("ppin", DEFAULT_PORTAL_PIN).c_str(), sizeof(cfg.portalPin));
  prefs.end();
  buildMqttTopics();
}

void saveConfig() {
  prefs.begin("net_cfg", false);
  prefs.putString("devid", cfg.deviceId);
  prefs.putString("ssid", cfg.ssid);
  prefs.putString("pass", cfg.pass);
  prefs.putString("mhost", cfg.mqttHost);
  prefs.putUShort("mport", cfg.mqttPort);
  prefs.putString("muser", cfg.mqttUser);
  prefs.putString("mpass", cfg.mqttPass);
  prefs.putString("token", cfg.cmdToken);
  prefs.putString("ppin", cfg.portalPin);
  prefs.end();
}

void loadSystemState() {
  prefs.begin("sys_state", true);
  sys.outdoor     = prefs.getBool("out", false);
  sys.outdoorAuto = prefs.getBool("outAuto", true);
  sys.room1       = prefs.getBool("r1", false);
  sys.room2       = prefs.getBool("r2", false);
  sys.room3       = prefs.getBool("r3", false);
  sys.doorOpen    = false;
  strlcpy(sys.mode, prefs.getString("mode", "home").c_str(), sizeof(sys.mode));
  strlcpy(sys.activeScene, prefs.getString("scene", "none").c_str(), sizeof(sys.activeScene));
  prefs.end();
}

void saveSystemState() {
  prefs.begin("sys_state", false);
  prefs.putBool("out", sys.outdoor);
  prefs.putBool("outAuto", sys.outdoorAuto);
  prefs.putBool("r1", sys.room1);
  prefs.putBool("r2", sys.room2);
  prefs.putBool("r3", sys.room3);
  prefs.putString("mode", sys.mode);
  prefs.putString("scene", sys.activeScene);
  prefs.end();
}

void saveCards() {
  prefs.begin("rfid_db", false);
  prefs.clear();
  prefs.putBool("init", true);
  prefs.putUChar("cnt", authCardCount);
  char k[8];
  for (uint8_t i = 0; i < authCardCount; i++) {
    snprintf(k, sizeof(k), "c%u", i);
    prefs.putString(k, authCards[i]);
  }
  prefs.end();
}

void loadCards() {
  prefs.begin("rfid_db", true);
  bool inited = prefs.getBool("init", false);
  uint8_t storedCnt = prefs.getUChar("cnt", 0);
  if (!inited) {
    // Ho tro doc du lieu cu neu da tung luu cnt > 0 truoc khi co co "init"
    if (storedCnt == 0 || storedCnt > MAX_CARDS) {
      prefs.end();
      authCardCount = 2;
      strlcpy(authCards[0], "01020304", sizeof(authCards[0])); // Wokwi Blue Card
      strlcpy(authCards[1], "11223344", sizeof(authCards[1])); // Wokwi Green Card
      saveCards();
      return;
    }
  }
  if (storedCnt > MAX_CARDS) storedCnt = MAX_CARDS;
  authCardCount = 0;
  char k[8];
  for (uint8_t i = 0; i < storedCnt; i++) {
    snprintf(k, sizeof(k), "c%u", i);
    String s = prefs.getString(k, "");
    char clean[21];
    if (normalizeCardUid(s.c_str(), clean, sizeof(clean))) {
      strlcpy(authCards[authCardCount++], clean, sizeof(authCards[0]));
    }
  }
  prefs.end();
}

bool isCardAuthorized(const char* uid) {
  for (uint8_t i = 0; i < authCardCount; i++) {
    if (strcasecmp(authCards[i], uid) == 0) return true;
  }
  return false;
}

bool addCard(const char* rawUid, char* normalizedOut = nullptr, size_t outSize = 0) {
  char clean[21];
  if (!normalizeCardUid(rawUid, clean, sizeof(clean))) return false;
  if (isCardAuthorized(clean) || authCardCount >= MAX_CARDS) return false;
  strlcpy(authCards[authCardCount++], clean, sizeof(authCards[0]));
  saveCards();
  if (normalizedOut && outSize > 0) strlcpy(normalizedOut, clean, outSize);
  return true;
}

bool removeCard(const char* rawUid, char* normalizedOut = nullptr, size_t outSize = 0) {
  char clean[21];
  if (!normalizeCardUid(rawUid, clean, sizeof(clean))) return false;
  for (uint8_t i = 0; i < authCardCount; i++) {
    if (strcasecmp(authCards[i], clean) == 0) {
      for (uint8_t j = i; j + 1 < authCardCount; j++) {
        strlcpy(authCards[j], authCards[j + 1], sizeof(authCards[j]));
      }
      authCardCount--;
      saveCards();
      if (normalizedOut && outSize > 0) strlcpy(normalizedOut, clean, outSize);
      return true;
    }
  }
  return false;
}

void factoryReset() {
  prefs.begin("net_cfg", false);   prefs.clear(); prefs.end();
  prefs.begin("sys_state", false); prefs.clear(); prefs.end();
  prefs.begin("rfid_db", false);   prefs.clear(); prefs.end();
  Serial.println(F("[SYS] Factory reset done. Rebooting..."));
  delay(300);
  ESP.restart();
}

// ===================== ACTUATORS =====================
void applyOutputs() {
  digitalWrite(PIN_LED_OUTDOOR, sys.outdoor ? HIGH : LOW);
  digitalWrite(PIN_LED_ROOM1,   sys.room1   ? HIGH : LOW);
  digitalWrite(PIN_LED_ROOM2,   sys.room2   ? HIGH : LOW);
  digitalWrite(PIN_LED_ROOM3,   sys.room3   ? HIGH : LOW);
}

void setDoor(bool open) {
  sys.doorOpen = open;
  if (!servoAttached) {
    servoDoor.setPeriodHertz(50);
    servoDoor.attach(PIN_SERVO, 500, 2400);
    servoAttached = true;
  }
  servoDoor.write(open ? 90 : 0);
  servoMoveMs = millis();
  if (open) {
    doorOpenedAtMs = millis();
  }
}

// ===================== MQTT SYNC (DATA CONTRACT) =====================
void publishState(const char* cmdId) {
  if (!mqtt.connected()) return;
  JsonDocument doc;
  doc["outdoor"]     = sys.outdoor;
  doc["outdoorAuto"] = sys.outdoorAuto;
  doc["room1"]       = sys.room1;
  doc["room2"]       = sys.room2;
  doc["room3"]       = sys.room3;
  doc["door"]        = sys.doorOpen;
  doc["mode"]        = sys.mode;
  doc["scene"]       = sys.activeScene;

  JsonArray cards = doc["rfidCards"].to<JsonArray>();
  for (uint8_t i = 0; i < authCardCount; i++) {
    cards.add(authCards[i]);
  }

  if (cmdId && strlen(cmdId) > 0) {
    doc["cmdId"] = cmdId;
  }

  char payload[512];
  size_t n = serializeJson(doc, payload, sizeof(payload));
  mqtt.publish(tState, (const uint8_t*)payload, n, true);
}

void publishSensors() {
  if (!mqtt.connected()) return;
  JsonDocument doc;
  if (sens.dhtOk) {
    doc["temperature"] = roundf(sens.temp * 10.0f) / 10.0f;
    doc["humidity"]    = roundf(sens.hum * 10.0f) / 10.0f;
  } else {
    doc["temperature"] = nullptr;
    doc["humidity"]    = nullptr;
  }
  doc["light"]     = sens.lightPct;
  doc["rssi"]      = WiFi.RSSI();
  doc["uptime_s"]  = millis() / 1000UL;
  doc["free_heap"] = ESP.getFreeHeap();

  char payload[256];
  size_t n = serializeJson(doc, payload, sizeof(payload));
  mqtt.publish(tTelemetry, (const uint8_t*)payload, n, false);
}

void publishAccessEvent(const char* eventName, const char* detail) {
  if (!mqtt.connected()) return;
  JsonDocument doc;
  doc["event"]  = eventName;
  doc["detail"] = detail;
  doc["door"]   = sys.doorOpen;
  doc["mode"]   = sys.mode;

  char payload[224];
  size_t n = serializeJson(doc, payload, sizeof(payload));
  mqtt.publish(tAccess, (const uint8_t*)payload, n, false);
}

// ===================== SCENES & MODES =====================
bool executeScene(const char* sceneName, const char* cmdId = nullptr) {
  if (!sceneName) return false;

  if (strcasecmp(sceneName, "leave_home") == 0) {
    sys.room1 = false;
    sys.room2 = false;
    sys.room3 = false;
    sys.outdoor = false;
    sys.outdoorAuto = false;
    setDoor(false);
    strlcpy(sys.mode, "away", sizeof(sys.mode));
    strlcpy(sys.activeScene, "leave_home", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState(cmdId);
    showLcdNotice("Scene: ROI NHA", "All OFF | AWAY", 2500);
    return true;
  }

  if (strcasecmp(sceneName, "welcome_home") == 0) {
    sys.room1 = true;
    sys.outdoorAuto = true;
    setDoor(true);
    strlcpy(sys.mode, "home", sizeof(sys.mode));
    strlcpy(sys.activeScene, "welcome_home", sizeof(sys.activeScene));
    evaluateAutoOutdoor(false);
    applyOutputs();
    saveSystemState();
    publishState(cmdId);
    publishAccessEvent("SCENE_OPEN", "welcome_home");
    showLcdNotice("Scene: VE NHA", "Door OPEN 5s", 2500);
    return true;
  }

  if (strcasecmp(sceneName, "night") == 0) {
    sys.room1 = false;
    sys.room2 = false;
    sys.room3 = false;
    sys.outdoorAuto = true;
    setDoor(false);
    strlcpy(sys.mode, "home", sizeof(sys.mode));
    strlcpy(sys.activeScene, "night", sizeof(sys.activeScene));
    evaluateAutoOutdoor(false);
    applyOutputs();
    saveSystemState();
    publishState(cmdId);
    showLcdNotice("Scene: BAN DEM", "Rooms OFF", 2500);
    return true;
  }

  if (strcasecmp(sceneName, "none") == 0) {
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    saveSystemState();
    publishState(cmdId);
    return true;
  }

  return false;
}

bool setMode(const char* newMode, const char* cmdId = nullptr) {
  if (!newMode) return false;
  if (strcasecmp(newMode, "home") != 0 &&
      strcasecmp(newMode, "away") != 0 &&
      strcasecmp(newMode, "manual") != 0 &&
      strcasecmp(newMode, "auto") != 0) return false;

  strlcpy(sys.mode, newMode, sizeof(sys.mode));
  for (size_t i = 0; sys.mode[i]; i++) {
    sys.mode[i] = (char)tolower((unsigned char)sys.mode[i]);
  }

  if (strcmp(sys.mode, "home") == 0 || strcmp(sys.mode, "auto") == 0) {
    sys.outdoorAuto = true;
    evaluateAutoOutdoor(false);
    applyOutputs();
  } else {
    sys.outdoorAuto = false;
  }

  strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
  saveSystemState();
  publishState(cmdId);
  showLcdNotice("System Mode:", sys.mode, 1800);
  return true;
}

// ===================== MQTT COMMAND HANDLER =====================
void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  if (strcmp(topic, tCommand) != 0) return;
  if (length == 0 || length >= 512) return;

  char raw[512];
  memcpy(raw, payload, length);
  raw[length] = '\0';

  JsonDocument doc;
  if (deserializeJson(doc, raw) != DeserializationError::Ok || !doc.is<JsonObject>()) {
    Serial.println(F("[MQTT] Ignored invalid JSON command"));
    return;
  }

  bool hasToken = !doc["token"].isNull();
#if REQUIRE_CMD_TOKEN
  const char* tok = doc["token"] | "";
  if (strcmp(tok, cfg.cmdToken) != 0) {
    Serial.println(F("[SEC] Rejected command: invalid or missing token"));
    publishAccessEvent("CMD_AUTH_FAIL", "INVALID_TOKEN");
    return;
  }
#else
  if (hasToken && strlen(cfg.cmdToken) > 0) {
    const char* tok = doc["token"] | "";
    if (strcmp(tok, cfg.cmdToken) != 0) {
      Serial.println(F("[SEC] Rejected command: invalid token"));
      publishAccessEvent("CMD_AUTH_FAIL", "INVALID_TOKEN");
      return;
    }
  }
#endif

  const char* cmdId  = doc["cmdId"] | "";
  const char* target = doc["target"] | "";
  JsonVariantConst val = doc["value"];
  if (strlen(target) == 0 || val.isNull()) {
    Serial.println(F("[MQTT] Command missing target or value"));
    return;
  }

  bool bVal = false;

  if (strcmp(target, "outdoor") == 0) {
    if (val.is<const char*>() && strcasecmp(val.as<const char*>(), "AUTO") == 0) {
      sys.outdoorAuto = true;
      evaluateAutoOutdoor(false);
    } else if (parseBoolValue(val, bVal)) {
      sys.outdoorAuto = false;
      sys.outdoor = bVal;
    } else {
      return;
    }
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState(cmdId);
    showLcdNotice("Outdoor Light:", sys.outdoorAuto ? "AUTO" : (sys.outdoor ? "ON" : "OFF"), 1500);
  } else if (strcmp(target, "outdoorAuto") == 0) {
    if (!parseBoolValue(val, bVal)) return;
    sys.outdoorAuto = bVal;
    if (sys.outdoorAuto) evaluateAutoOutdoor(false);
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState(cmdId);
    showLcdNotice("Outdoor Auto:", sys.outdoorAuto ? "ON" : "OFF", 1500);
  } else if (strcmp(target, "room1") == 0) {
    if (!parseBoolValue(val, bVal)) return;
    sys.room1 = bVal;
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState(cmdId);
    showLcdNotice("Room 1 Light:", sys.room1 ? "ON" : "OFF", 1400);
  } else if (strcmp(target, "room2") == 0) {
    if (!parseBoolValue(val, bVal)) return;
    sys.room2 = bVal;
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState(cmdId);
    showLcdNotice("Room 2 Light:", sys.room2 ? "ON" : "OFF", 1400);
  } else if (strcmp(target, "room3") == 0) {
    if (!parseBoolValue(val, bVal)) return;
    sys.room3 = bVal;
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState(cmdId);
    showLcdNotice("Room 3 Light:", sys.room3 ? "ON" : "OFF", 1400);
  } else if (strcmp(target, "door") == 0) {
    if (!parseBoolValue(val, bVal)) return;
    setDoor(bVal);
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    publishState(cmdId);
    showLcdNotice("Door Remote:", bVal ? "OPEN (auto 5s)" : "CLOSED", 2000);
    publishAccessEvent(bVal ? "REMOTE_OPEN" : "REMOTE_CLOSE", "MQTT");
  } else if (strcmp(target, "mode") == 0) {
    if (!val.is<const char*>()) return;
    setMode(val.as<const char*>(), cmdId);
  } else if (strcmp(target, "scene") == 0) {
    if (!val.is<const char*>()) return;
    executeScene(val.as<const char*>(), cmdId);
  } else if (strcmp(target, "rfidAdd") == 0) {
    if (!val.is<const char*>()) return;
    char cleanUid[21];
    if (!addCard(val.as<const char*>(), cleanUid, sizeof(cleanUid))) {
      Serial.println(F("[RFID] Remote add failed (invalid/duplicate/full)"));
      return;
    }
    publishState(cmdId);
    publishAccessEvent("RFID_CARD_ADDED", cleanUid);
    showLcdNotice("RFID Added:", cleanUid, 2000);
  } else if (strcmp(target, "rfidRemove") == 0) {
    if (!val.is<const char*>()) return;
    char cleanUid[21];
    if (!removeCard(val.as<const char*>(), cleanUid, sizeof(cleanUid))) {
      Serial.println(F("[RFID] Remote remove failed (not found)"));
      return;
    }
    publishState(cmdId);
    publishAccessEvent("RFID_CARD_REMOVED", cleanUid);
    showLcdNotice("RFID Removed:", cleanUid, 2000);
  } else {
    Serial.printf("[MQTT] Unknown target '%s'\n", target);
  }
}

// ===================== CAPTIVE PORTAL (WIFI PROVISIONING) =====================
String htmlEscape(const String& s) {
  String out;
  out.reserve(s.length());
  for (size_t i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '&') out += F("&amp;");
    else if (c == '<') out += F("&lt;");
    else if (c == '>') out += F("&gt;");
    else if (c == '"') out += F("&quot;");
    else if (c == '\'') out += F("&#39;");
    else out += c;
  }
  return out;
}

void handlePortalRoot() {
  esp_task_wdt_reset();
  int n = WiFi.scanNetworks(false, false);
  esp_task_wdt_reset();

  String page = F("<!DOCTYPE html><html><head><meta charset='utf-8'>"
                  "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                  "<title>SmartHome Wi-Fi Setup</title>"
                  "<style>body{font-family:sans-serif;max-width:420px;margin:16px auto;padding:0 12px;}"
                  "input,button{width:100%;padding:10px;margin:6px 0;box-sizing:border-box;}"
                  ".net{padding:8px;border:1px solid #cbd5e1;margin:4px 0;cursor:pointer;border-radius:6px;}"
                  "button{background:#0f62fe;color:#fff;border:0;border-radius:6px;font-weight:bold;}</style>"
                  "<script>function pick(el){document.getElementById('ssid').value=el.getAttribute('data-ssid');}</script></head><body>"
                  "<h2>Cai dat Wi-Fi & MQTT</h2><div><b>Chon mang Wi-Fi:</b>");

  for (int i = 0; i < n && i < 12; i++) {
    String rawSsid = WiFi.SSID(i);
    if (rawSsid.length() == 0) continue;
    String ss = htmlEscape(rawSsid);
    page += "<div class='net' data-ssid=\"" + ss + "\" onclick='pick(this)'>" + ss +
            " (" + String(WiFi.RSSI(i)) + " dBm)</div>";
  }
  WiFi.scanDelete();

  page += F("</div><form method='POST' action='/save'>"
            "<label>Device ID</label><input name='id' required value='");
  page += htmlEscape(cfg.deviceId);
  page += F("'><label>Wi-Fi SSID</label><input id='ssid' name='s' required value='");
  page += htmlEscape(cfg.ssid);
  page += F("'><label>Wi-Fi Password (de trong neu giu nguyen mang cu)</label><input name='p' type='password' placeholder='Nhap mat khau Wi-Fi'>"
            "<label>MQTT Host</label><input name='h' value='");
  page += htmlEscape(cfg.mqttHost);
  page += F("'><label>MQTT Port (8883=TLS, 1883=TCP)</label><input name='pt' type='number' value='");
  page += String(cfg.mqttPort);
  page += F("'><label>MQTT Username</label><input name='u' value='");
  page += htmlEscape(cfg.mqttUser);
  page += F("'><label>MQTT Password (de trong neu giu nguyen)</label><input name='mp' type='password'>"
            "<label>Command Token (de trong neu giu nguyen)</label><input name='tk' type='password'>"
            "<label>Setup PIN</label><input name='pin' type='password' required placeholder='Mac dinh: admin2026'>"
            "<button type='submit'>Luu & Khoi dong lai</button></form></body></html>");

  portalServer.send(200, "text/html", page);
}

void handlePortalSave() {
  if (!portalServer.hasArg("pin") || portalServer.arg("pin") != cfg.portalPin) {
    portalServer.send(403, "text/plain", "Sai Setup PIN!");
    return;
  }
  String newId = portalServer.arg("id");
  newId.trim();
  if (!isValidDeviceId(newId.c_str())) {
    portalServer.send(400, "text/plain", "Device ID khong hop le (chi dung a-z, A-Z, 0-9, _, -, toi da 32 ky tu)!");
    return;
  }

  String newSsid = portalServer.arg("s");
  newSsid.trim();
  if (newSsid.length() == 0) {
    portalServer.send(400, "text/plain", "SSID khong duoc de trong!");
    return;
  }

  strlcpy(cfg.deviceId, newId.c_str(), sizeof(cfg.deviceId));
  bool ssidChanged = (newSsid != cfg.ssid);
  strlcpy(cfg.ssid, newSsid.c_str(), sizeof(cfg.ssid));
  if (portalServer.hasArg("p") && (portalServer.arg("p").length() > 0 || ssidChanged)) {
    strlcpy(cfg.pass, portalServer.arg("p").c_str(), sizeof(cfg.pass));
  }
  if (portalServer.hasArg("h") && portalServer.arg("h").length() > 0) {
    String host = portalServer.arg("h");
    host.trim();
    strlcpy(cfg.mqttHost, host.c_str(), sizeof(cfg.mqttHost));
  }
  if (portalServer.hasArg("pt") && portalServer.arg("pt").toInt() > 0 && portalServer.arg("pt").toInt() <= 65535) {
    cfg.mqttPort = (uint16_t)portalServer.arg("pt").toInt();
  }
  if (portalServer.hasArg("u")) {
    String user = portalServer.arg("u");
    user.trim();
    strlcpy(cfg.mqttUser, user.c_str(), sizeof(cfg.mqttUser));
  }
  if (portalServer.hasArg("mp") && portalServer.arg("mp").length() > 0) {
    strlcpy(cfg.mqttPass, portalServer.arg("mp").c_str(), sizeof(cfg.mqttPass));
  }
  if (portalServer.hasArg("tk") && portalServer.arg("tk").length() > 0) {
    strlcpy(cfg.cmdToken, portalServer.arg("tk").c_str(), sizeof(cfg.cmdToken));
  }

  saveConfig();
  portalServer.send(200, "text/html", "<h3>Da luu!</h3><p>ESP32 dang khoi dong lai...</p>");
  delay(600);
  ESP.restart();
}

void startCaptivePortal() {
  if (portalActive) return;
  portalActive = true;
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(AP_SETUP_SSID, AP_SETUP_PASS);
  dnsServer.start(53, "*", WiFi.softAPIP());

  portalServer.on("/", HTTP_GET, handlePortalRoot);
  portalServer.on("/save", HTTP_POST, handlePortalSave);
  portalServer.onNotFound(handlePortalRoot);
  portalServer.begin();

  Serial.printf("[PORTAL] AP '%s' (pass: %s) -> http://%s\n",
                AP_SETUP_SSID, AP_SETUP_PASS, WiFi.softAPIP().toString().c_str());
  showLcdNotice("WiFi Setup AP", WiFi.softAPIP().toString().c_str(), 8000);
}

// ===================== LOCAL BUTTONS (FR-06) =====================
bool isButtonPressedEvent(DebouncedBtn& b) {
  bool reading = digitalRead(b.pin);
  unsigned long now = millis();
  if (reading != b.lastReading) {
    b.lastChangeMs = now;
    b.lastReading = reading;
  }
  if ((now - b.lastChangeMs) > 40 && reading != b.stableState) {
    b.stableState = reading;
    if (b.stableState == LOW) return true;
  }
  return false;
}

void pollLocalButtons() {
  if (isButtonPressedEvent(btnR1)) {
    sys.room1 = !sys.room1;
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState();
    showLcdNotice("Room 1 Light:", sys.room1 ? "ON" : "OFF", 1400);
  }

  if (isButtonPressedEvent(btnR2)) {
    sys.room2 = !sys.room2;
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState();
    showLcdNotice("Room 2 Light:", sys.room2 ? "ON" : "OFF", 1400);
  }

  if (isButtonPressedEvent(btnR3)) {
    sys.room3 = !sys.room3;
    strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
    applyOutputs();
    saveSystemState();
    publishState();
    showLcdNotice("Room 3 Light:", sys.room3 ? "ON" : "OFF", 1400);
  }

  // Nut DOOR / WIFI: nhan nhanh mo/dong cua (mo tu dong dong sau 5s), giu 3s mo Portal, giu 8s Reset
  bool pressed = (digitalRead(PIN_BTN_DOOR) == LOW);
  unsigned long now = millis();
  if (pressed && !doorBtnDown) {
    doorBtnPressMs = now;
    doorBtnDown = true;
  } else if (pressed && doorBtnDown) {
    unsigned long held = now - doorBtnPressMs;
    if (held >= 8000) factoryReset();
    else if (held >= 3000 && !portalActive) startCaptivePortal();
  } else if (!pressed && doorBtnDown) {
    unsigned long held = now - doorBtnPressMs;
    if (held >= 50 && held < 3000) {
      setDoor(!sys.doorOpen);
      strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
      publishState();
      publishAccessEvent(sys.doorOpen ? "LOCAL_OPEN" : "LOCAL_CLOSE", "BUTTON");
      showLcdNotice("Door Local:", sys.doorOpen ? "OPEN (auto 5s)" : "CLOSED", 1800);
    }
    doorBtnDown = false;
  }
}

// ===================== SENSORS & AUTO OUTDOOR LIGHT =====================
int readAdcAvg(uint8_t pin, uint8_t samples = 8) {
  long sum = 0;
  for (uint8_t i = 0; i < samples; i++) sum += analogRead(pin);
  return (int)(sum / samples);
}

bool evaluateAutoOutdoor(bool publishChange) {
  if (!sys.outdoorAuto) return false;
  bool prevOutdoor = sys.outdoor;
  // Hysteresis: bat den ngoai troi khi anh sang < 40%, tat khi > 50%
  if (sens.lightPct < 40) {
    sys.outdoor = true;
  } else if (sens.lightPct > 50) {
    sys.outdoor = false;
  }
  if (sys.outdoor != prevOutdoor) {
    applyOutputs();
    saveSystemState();
    if (publishChange) publishState();
    Serial.printf("[AUTO] Light=%d%% -> Outdoor=%s\n",
                  sens.lightPct, sys.outdoor ? "ON" : "OFF");
    return true;
  }
  return false;
}

void sampleLdrAndAuto(bool publishChange) {
  // Tren module LDR Wokwi va module LDR 3 chan pho bien:
  // Troi cang toi -> dien tro LDR tang -> dien ap AO tang (tien gan 4095)
  // Troi cang sang -> dien ap AO giam (tien gan 0)
  int ldrAdc = readAdcAvg(PIN_LDR_AO);
  sens.lightPct = constrain(map(ldrAdc, 4095, 0, 0, 100), 0, 100);
  evaluateAutoOutdoor(publishChange);
}

void sampleDht() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (!isnan(t) && !isnan(h)) {
    sens.temp = t;
    sens.hum  = h;
    sens.dhtOk = true;
    dhtFailStreak = 0;
  } else {
    if (dhtFailStreak < 10) dhtFailStreak++;
    // Cho phep 1 lan doc hut tam thoi; sau 2 lan lien tiep bao null theo Data Contract
    if (dhtFailStreak >= 2) {
      sens.dhtOk = false;
    }
  }
}

// ===================== RFID =====================
void pollRfid() {
  unsigned long now = millis();
  if (rfidLockedOut) {
    if (now - rfidLockoutStartMs < RFID_LOCKOUT_MS) return;
    rfidLockedOut = false;
  }
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;

  char uidStr[21] = "";
  size_t pos = 0;
  for (byte i = 0; i < rfid.uid.size && pos + 2 < sizeof(uidStr); i++) {
    pos += snprintf(uidStr + pos, sizeof(uidStr) - pos, "%02X", rfid.uid.uidByte[i]);
  }
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  Serial.printf("[RFID] UID=%s\n", uidStr);
  if (isCardAuthorized(uidStr)) {
    rfidFailStreak = 0;
    setDoor(true);
    if (strcmp(sys.mode, "away") == 0) {
      strlcpy(sys.mode, "home", sizeof(sys.mode));
      sys.outdoorAuto = true;
      strlcpy(sys.activeScene, "none", sizeof(sys.activeScene));
      evaluateAutoOutdoor(false);
      applyOutputs();
      saveSystemState();
    }
    showLcdNotice("RFID GRANTED", "Door OPEN (5s)", 2500);
    publishState();
    publishAccessEvent("RFID_GRANTED", uidStr);
  } else {
    rfidFailStreak++;
    showLcdNotice("RFID DENIED!", uidStr, 2200);
    publishAccessEvent("RFID_DENIED", uidStr);
    if (rfidFailStreak >= 3) {
      rfidFailStreak = 0;
      rfidLockedOut = true;
      rfidLockoutStartMs = now;
      showLcdNotice("RFID LOCKED 15s", "Too many tries!", 3500);
      publishAccessEvent("RFID_LOCKOUT", uidStr);
    }
  }
}

void checkRfidHealth() {
  byte ver = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  if (ver == 0x00 || ver == 0xFF) rfid.PCD_Init();
}

// ===================== WIFI & MQTT =====================
void configureMqttTransport() {
  if (isTlsPort(cfg.mqttPort)) {
#if TLS_VERIFY_CA
    tlsClient.setCACert(ROOT_CA_PEM);
#else
    tlsClient.setInsecure();
#endif
    tlsClient.setHandshakeTimeout(8);
    mqtt.setClient(tlsClient);
  } else {
    mqtt.setClient(plainClient);
  }
  mqtt.setServer(cfg.mqttHost, cfg.mqttPort);
  mqtt.setSocketTimeout(8);
  mqtt.setKeepAlive(30);
  mqtt.setBufferSize(1024);
  mqtt.setCallback(onMqttMessage);
}

void maintainWifi() {
  if (strlen(cfg.ssid) == 0) {
    startCaptivePortal();
    return;
  }

  wl_status_t st = WiFi.status();
  if (st == WL_CONNECTED) {
    wifiBackoffMs = 8000;
    wifiFailCount = 0;
    return;
  }

  // Giu on dinh kenh SoftAP khi nguoi dung dang truy cap Captive Portal
  if (portalActive && WiFi.softAPgetStationNum() > 0) {
    return;
  }

  unsigned long now = millis();
  if (now - lastWifiTryMs < wifiBackoffMs) return;
  lastWifiTryMs = now;

  wifiFailCount++;
  Serial.printf("[WIFI] Retry '%s' (try %u)...\n", cfg.ssid, wifiFailCount);
  WiFi.disconnect(false, false);
  WiFi.begin(cfg.ssid, cfg.pass);

  wifiBackoffMs = min(wifiBackoffMs * 2UL, 30000UL);
  if (wifiFailCount >= 5 && !portalActive) startCaptivePortal();
}

void maintainMqtt() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (mqtt.connected()) {
    mqtt.loop();
    return;
  }

  unsigned long now = millis();
  if (now - lastMqttTryMs < mqttBackoffMs) return;
  lastMqttTryMs = now;

  char clientId[64];
  snprintf(clientId, sizeof(clientId), "%s_%04X", cfg.deviceId, (uint16_t)(ESP.getEfuseMac() & 0xFFFF));

  const char* user = strlen(cfg.mqttUser) > 0 ? cfg.mqttUser : nullptr;
  const char* pass = strlen(cfg.mqttUser) > 0 ? cfg.mqttPass : nullptr;

  esp_task_wdt_reset();
  Serial.printf("[MQTT] Connecting %s:%u (%s) as %s...\n",
                cfg.mqttHost, cfg.mqttPort, isTlsPort(cfg.mqttPort) ? "TLS" : "TCP", clientId);
  bool ok = mqtt.connect(clientId, user, pass, tStatus, 1, true, "{\"online\":false}");
  esp_task_wdt_reset();

  if (ok) {
    mqttBackoffMs = 2000;
    mqtt.publish(tStatus, "{\"online\":true}", true);
    mqtt.subscribe(tCommand, 1);
    Serial.printf("[MQTT] Connected! Subscribed: %s\n", tCommand);
    publishState();
    publishSensors();
  } else {
    Serial.printf("[MQTT] Failed rc=%d, retry in %lu ms\n", mqtt.state(), mqttBackoffMs);
    mqttBackoffMs = min(mqttBackoffMs * 2UL, 30000UL);
  }
}

// ===================== LCD & SERIAL CLI =====================
void updateLcd() {
  if (lcdHoldDurMs > 0) {
    if (millis() - lcdHoldStartMs < lcdHoldDurMs) return;
    lcdHoldDurMs = 0;
  }

  char l0[17], l1[17];
  if (lcdPage == 0) {
    if (sens.dhtOk) {
      snprintf(l0, sizeof(l0), "T:%4.1fC H:%3.0f%%", sens.temp, sens.hum);
    } else {
      snprintf(l0, sizeof(l0), "T: --.-C H: --%%");
    }
    snprintf(l1, sizeof(l1), "Lx:%3d%% Out:%s", sens.lightPct, sys.outdoor ? "ON " : "OFF");
  } else {
    snprintf(l0, sizeof(l0), "R:%d%d%d Out:%d D:%c",
             sys.room1, sys.room2, sys.room3, sys.outdoor, sys.doorOpen ? 'O' : 'C');
    snprintf(l1, sizeof(l1), "W:%c M:%c %-6.6s",
             WiFi.status() == WL_CONNECTED ? '1' : '0',
             mqtt.connected() ? '1' : '0',
             portalActive ? "AP_ON" : sys.mode);
  }
  lcdPrintRow(0, l0);
  lcdPrintRow(1, l1);
  lcdPage = (lcdPage + 1) % 2;
}

void processSerial(char* line) {
  if (strncmp(line, "WIFI ", 5) == 0) {
    char* ss = strtok(line + 5, " ");
    char* pw = strtok(NULL, "");
    if (ss) {
      strlcpy(cfg.ssid, ss, sizeof(cfg.ssid));
      strlcpy(cfg.pass, pw ? pw : "", sizeof(cfg.pass));
      saveConfig();
      Serial.println(F("[CLI] Wi-Fi updated. Rebooting..."));
      delay(200);
      ESP.restart();
    }
  } else if (strncmp(line, "MQTT ", 5) == 0) {
    char* host = strtok(line + 5, " ");
    char* portStr = strtok(NULL, " ");
    char* user = strtok(NULL, " ");
    char* pass = strtok(NULL, "");
    int port = portStr ? atoi(portStr) : 0;
    if (host && port > 0 && port <= 65535) {
      strlcpy(cfg.mqttHost, host, sizeof(cfg.mqttHost));
      cfg.mqttPort = (uint16_t)port;
      strlcpy(cfg.mqttUser, user ? user : "", sizeof(cfg.mqttUser));
      strlcpy(cfg.mqttPass, pass ? pass : "", sizeof(cfg.mqttPass));
      saveConfig();
      Serial.println(F("[CLI] MQTT updated. Rebooting..."));
      delay(200);
      ESP.restart();
    } else {
      Serial.println(F("[CLI] Usage: MQTT <host> <port> [user] [pass]"));
    }
  } else if (strncmp(line, "DEVICE ", 7) == 0) {
    const char* id = line + 7;
    if (isValidDeviceId(id)) {
      strlcpy(cfg.deviceId, id, sizeof(cfg.deviceId));
      saveConfig();
      Serial.println(F("[CLI] Device ID updated. Rebooting..."));
      delay(200);
      ESP.restart();
    } else {
      Serial.println(F("[CLI] Invalid Device ID (use a-z, A-Z, 0-9, _, -, max 32 chars)"));
    }
  } else if (strncmp(line, "CARD ADD ", 9) == 0) {
    char uid[21];
    if (addCard(line + 9, uid, sizeof(uid))) {
      Serial.printf("[RFID] Added %s\n", uid);
      publishState();
      publishAccessEvent("RFID_CARD_ADDED", uid);
    } else {
      Serial.println(F("[RFID] Failed (invalid hex UID, duplicate, or max 10 cards)"));
    }
  } else if (strncmp(line, "CARD DEL ", 9) == 0) {
    char uid[21];
    if (removeCard(line + 9, uid, sizeof(uid))) {
      Serial.printf("[RFID] Removed %s\n", uid);
      publishState();
      publishAccessEvent("RFID_CARD_REMOVED", uid);
    } else {
      Serial.println(F("[RFID] Not found"));
    }
  } else if (strcmp(line, "CARD LIST") == 0) {
    Serial.printf("[RFID] Authorized cards (%u/%u):", authCardCount, MAX_CARDS);
    for (uint8_t i = 0; i < authCardCount; i++) Serial.printf(" %s", authCards[i]);
    Serial.println();
  } else if (strcmp(line, "PORTAL") == 0) {
    startCaptivePortal();
  } else if (strcmp(line, "INFO") == 0) {
    Serial.printf("[INFO] DevID=%s SSID=%s IP=%s MQTT=%s:%u(%s) DHT=%s(%.1fC,%.1f%%) Lx=%d%% Out=%d(auto=%d) R=%d%d%d Door=%d Mode=%s Scene=%s Cards=%u Heap=%lu\n",
                  cfg.deviceId, cfg.ssid, WiFi.localIP().toString().c_str(),
                  cfg.mqttHost, cfg.mqttPort, mqtt.connected() ? "UP" : "DOWN",
                  sens.dhtOk ? "OK" : "ERR", sens.temp, sens.hum,
                  sens.lightPct, sys.outdoor, sys.outdoorAuto,
                  sys.room1, sys.room2, sys.room3, sys.doorOpen,
                  sys.mode, sys.activeScene, authCardCount, (unsigned long)ESP.getFreeHeap());
  } else if (strcmp(line, "RESET") == 0) {
    factoryReset();
  } else {
    Serial.println(F("[CLI] WIFI <ssid> <pass> | MQTT <host> <port> [user] [pass] | DEVICE <id> | CARD ADD/DEL <uid> | CARD LIST | PORTAL | INFO | RESET"));
  }
}

void pollSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      serialBuf[serialIdx] = '\0';
      if (serialIdx > 0) processSerial(serialBuf);
      serialIdx = 0;
    } else if (serialIdx < sizeof(serialBuf) - 1) {
      serialBuf[serialIdx++] = c;
    }
  }
}

// ===================== SETUP & LOOP =====================
void setup() {
  Serial.begin(115200);
  analogReadResolution(12);

  pinMode(PIN_LED_OUTDOOR, OUTPUT);
  pinMode(PIN_LED_ROOM1,   OUTPUT);
  pinMode(PIN_LED_ROOM2,   OUTPUT);
  pinMode(PIN_LED_ROOM3,   OUTPUT);

  pinMode(PIN_BTN_ROOM1, INPUT_PULLUP);
  pinMode(PIN_BTN_ROOM2, INPUT_PULLUP);
  pinMode(PIN_BTN_ROOM3, INPUT_PULLUP);
  pinMode(PIN_BTN_DOOR,  INPUT_PULLUP);

  Wire.begin(21, 22);
  lcd.init();
  lcd.backlight();
  showLcdNotice("SmartHome Grp17", "Booting...", 1800);

  dht.begin();
  SPI.begin(18, 19, 23, PIN_RFID_SS);
  rfid.PCD_Init();

  loadConfig();
  loadCards();
  loadSystemState();

  // Doc cam bien lan dau truoc khi ket noi MQTT de ban tin dau tien co so lieu that
  sampleDht();
  sampleLdrAndAuto(false);
  applyOutputs();
  setDoor(false);

  unsigned long bootNow = millis();
  lastDhtMs = bootNow;
  lastLdrMs = bootNow;

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  if (strlen(cfg.ssid) > 0) {
    Serial.printf("[WIFI] Connecting '%s'...\n", cfg.ssid);
    WiFi.begin(cfg.ssid, cfg.pass);
    lastWifiTryMs = millis(); // Tranh goi de WiFi.begin() gay loi sta is connecting
  }

  configureMqttTransport();
  initWatchdog();
  Serial.printf("[SYS] Group 17 SmartHome Ready (deviceId=%s). Type INFO.\n", cfg.deviceId);
}

void loop() {
  esp_task_wdt_reset();

  pollSerial();
  pollLocalButtons();
  pollRfid();

  if (portalActive) {
    dnsServer.processNextRequest();
    portalServer.handleClient();
  }

  maintainWifi();
  maintainMqtt();

  unsigned long now = millis();

  // Ngat xung Servo SG90 sau 700ms de chong rung va nong khi chay lau dai
  if (servoAttached && (now - servoMoveMs >= 700)) {
    servoDoor.detach();
    servoAttached = false;
  }

  // Moi thao tac mo cua (RFID, nut bam, MQTT, scene) deu tu dong dong sau 5 giay
  if (sys.doorOpen && (now - doorOpenedAtMs >= DOOR_AUTO_CLOSE_MS)) {
    setDoor(false);
    publishState();
    publishAccessEvent("AUTO_CLOSE", "TIMER_5S");
    showLcdNotice("Door Auto-Close", "Status: CLOSED", 1600);
    Serial.println(F("[DOOR] Auto-closed after 5s"));
  }

  if (now - lastLdrMs >= LDR_SAMPLE_INTERVAL_MS) {
    lastLdrMs = now;
    sampleLdrAndAuto(true);
  }

  if (now - lastDhtMs >= DHT_SAMPLE_INTERVAL_MS) {
    lastDhtMs = now;
    sampleDht();
  }

  if (now - lastPublishMs >= TELEMETRY_INTERVAL_MS) {
    lastPublishMs = now;
    publishSensors();
  }

  if (now - lastLcdMs >= 2000) {
    lastLcdMs = now;
    updateLcd();
  }

  if (now - lastRfidHealthMs >= 15000) {
    lastRfidHealthMs = now;
    checkRfidHealth();
  }
}
