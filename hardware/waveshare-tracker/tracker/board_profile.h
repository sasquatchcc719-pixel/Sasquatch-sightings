#pragma once
namespace TrackerBoard {
#ifdef SASQUATCH_LILYGO_SIM7670G_S3
constexpr char NAME[] = "LILYGO-T-SIM7670G-S3-H802";
constexpr int MODEM_RX = 5, MODEM_TX = 4;
#else
constexpr char NAME[] = "ESP32-S3-SIM7670G-4G-V2";
constexpr int MODEM_RX = 17, MODEM_TX = 18;
#endif
}
