#pragma once
#include <cstdint>
#include <cstring>

constexpr int HIGH = 1;
inline int testDataLevel = HIGH;
inline int digitalRead(int) { return testDataLevel; }

class OneWire {
 public:
  int pin = -1;
  bool present = true;
  uint8_t lastCommand = 0;
  uint8_t scratchpad[9] = {0x78, 0x01, 0, 0, 0x7f, 0, 0, 0, 0xaa};
  void begin(int value) { pin = value; }
  bool reset() { return present; }
  void skip() {}
  void write(uint8_t value) { lastCommand = value; }
  void read_bytes(uint8_t *out, uint16_t size) { std::memcpy(out, scratchpad, size); }
  // The library owns CRC calculation; fixtures select matching/mismatching CRCs.
  static uint8_t crc8(const uint8_t *, uint8_t) { return 0xaa; }
};
