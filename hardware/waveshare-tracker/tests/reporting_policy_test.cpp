#include <cassert>
#include "../tracker/reporting_policy.h"

int main() {
  using namespace ReportingPolicy;

  assert(shouldSaveFix(0, false));
  assert(shouldSaveFix(1000, true));
  assert(!shouldSaveFix(1000, false));

  assert(uploadIntervalMs(true, false) == 30000);
  assert(uploadIntervalMs(false, true) == 10000);
  assert(uploadIntervalMs(false, false) == 300000);

  // A road test resumed driving with the previous parked deadline still set.
  assert(shouldAdvanceMovingUpload(31000, 1000, 301000, true, false));
  assert(!shouldAdvanceMovingUpload(30999, 1000, 301000, true, false));
  assert(!shouldAdvanceMovingUpload(31000, 1000, 301000, false, false));
  assert(!shouldAdvanceMovingUpload(31000, 1000, 301000, true, true));
  assert(!shouldAdvanceMovingUpload(31000, 1000, 30000, true, false));
  const uint32_t beforeWrap = UINT32_MAX - 5000;
  assert(shouldAdvanceMovingUpload(24999, beforeWrap, 294999, true, false));
  assert(!shouldAdvanceMovingUpload(24998, beforeWrap, 294999, true, false));

  assert(otaCheckDue(1000, 0));
  assert(!otaCheckDue(OTA_CHECK_INTERVAL_MS - 1, 1));
  assert(otaCheckDue(OTA_CHECK_INTERVAL_MS + 1, 1));

  assert(temperatureSampleDue(1, 0));
  assert(!temperatureSampleDue(TEMPERATURE_SAMPLE_INTERVAL_MS, 1));
  assert(temperatureSampleDue(TEMPERATURE_SAMPLE_INTERVAL_MS + 1, 1));
}
