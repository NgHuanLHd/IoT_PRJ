#pragma once

// Copy file nay thanh secrets.h va dien thong tin that.
// KHONG commit firmware/secrets.h len GitHub cong khai.
#define DEFAULT_DEVICE_ID   "esp32-01"

#define DEFAULT_WIFI_SSID   "Wokwi-GUEST"
#define DEFAULT_WIFI_PASS   ""

// Dung port 8883 cho EMQX Cloud Serverless (TLS), hoac port 1883 cho broker local (npm run broker)
#define DEFAULT_MQTT_HOST   "<your-deployment>.emqxsl.com"
#define DEFAULT_MQTT_PORT   8883
#define DEFAULT_MQTT_USER   "esp32-01"
#define DEFAULT_MQTT_PASS   "<your-mqtt-password>"

#define DEFAULT_CMD_TOKEN   "SH2026_KEY"
#define DEFAULT_PORTAL_PIN  "admin2026"
#define AP_SETUP_SSID       "SmartHome-Setup"
#define AP_SETUP_PASS       "smarthome2026"
