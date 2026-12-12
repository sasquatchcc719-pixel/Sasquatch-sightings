#pragma once
#ifdef SASQUATCH_LILYGO_SIM7670G_S3
constexpr char FIRMWARE[] = "sasquatch-lilygo-h802/0.1.2";
constexpr uint32_t FIRMWARE_SEQUENCE = 10;
#else
constexpr char FIRMWARE[] = "sasquatch-waveshare-v2/0.4.3";
constexpr uint32_t FIRMWARE_SEQUENCE = 5;
#endif
constexpr bool OTA_ROLLBACK_TEST = false;
