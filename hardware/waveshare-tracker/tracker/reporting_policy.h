#pragma once
#include <stdint.h>

namespace ReportingPolicy {
constexpr uint32_t MOVING_UPLOAD_INTERVAL_MS = 30000;
constexpr uint32_t BACKLOG_UPLOAD_INTERVAL_MS = 10000;
constexpr uint32_t PARKED_UPLOAD_INTERVAL_MS = 300000;
constexpr uint32_t OTA_CHECK_INTERVAL_MS = 6u * 60u * 60u * 1000u;
constexpr uint32_t TEMPERATURE_SAMPLE_INTERVAL_MS = 300000;

inline bool shouldSaveFix(int64_t lastSavedEpoch, bool moving) {
  return moving || !lastSavedEpoch;
}

inline uint32_t uploadIntervalMs(bool moving, bool backlog) {
  if (backlog) return BACKLOG_UPLOAD_INTERVAL_MS;
  return moving ? MOVING_UPLOAD_INTERVAL_MS : PARKED_UPLOAD_INTERVAL_MS;
}

inline bool shouldAdvanceMovingUpload(uint32_t now, uint32_t lastUpload,
                                     uint32_t nextUpload, bool moving, bool retrying) {
  return moving && !retrying && now - lastUpload >= MOVING_UPLOAD_INTERVAL_MS &&
    int32_t(nextUpload - now) > 0;
}

inline bool otaCheckDue(uint32_t now, uint32_t lastCheck) {
  return !lastCheck || now - lastCheck >= OTA_CHECK_INTERVAL_MS;
}

inline bool temperatureSampleDue(uint32_t now, uint32_t lastSample) {
  return !lastSample || now - lastSample >= TEMPERATURE_SAMPLE_INTERVAL_MS;
}
}
