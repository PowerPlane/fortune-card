// The MCU's own 256 bytes of EEPROM.

#pragma once

#include <stdint.h>

class EEPROMClass {
  public:
    uint8_t read(int address);
    void write(int address, uint8_t value);
    void update(int address, uint8_t value);
};

extern EEPROMClass EEPROM;
