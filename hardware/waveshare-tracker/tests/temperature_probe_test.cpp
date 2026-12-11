#include <cassert>
#include <cmath>
#include <cstring>
#include "../tracker/temperature_probe.h"

int main() {
  using namespace TemperatureProbe;
#ifdef SASQUATCH_LILYGO_SIM7670G_S3
  static_assert(PIN == 14);
#else
  static_assert(PIN == 1);
#endif
  begin();
  assert(bus.pin == PIN);
  poll(999);
  assert(bus.lastCommand == 0);
  poll(1000);
  assert(bus.lastCommand == 0x44 && converting);
  poll(1749);
  assert(std::isnan(celsius));
  poll(1750);
  assert(bus.lastCommand == 0xbe && !converting);
  assert(celsius == 23.5f && std::strcmp(status, "ok") == 0);

  // Disconnects must invalidate the previous temperature, then recover.
  bus.present = false;
  poll(2750);
  assert(std::isnan(celsius) && std::strcmp(status, "no_presence") == 0);
  testDataLevel = 0;
  poll(3750);
  assert(std::isnan(celsius) && std::strcmp(status, "data_line_low") == 0);
  bus.present = true;
  testDataLevel = HIGH;
  bus.scratchpad[0] = 0x5e; bus.scratchpad[1] = 0xff;
  poll(4750); poll(5500);
  assert(celsius == -10.125f);

  bus.scratchpad[8] = 0;
  poll(6500); poll(7250);
  assert(std::isnan(celsius) && std::strcmp(status, "bad_crc") == 0);
  bus.scratchpad[8] = 0xaa;
  bus.scratchpad[4] = 0;
  poll(8250); poll(9000);
  assert(std::isnan(celsius) && std::strcmp(status, "invalid_scratchpad") == 0);
  bus.scratchpad[4] = 0x7f;
  bus.scratchpad[0] = 0; bus.scratchpad[1] = 0x08; // 128C, outside probe range.
  poll(10000); poll(10750);
  assert(std::isnan(celsius));
}
