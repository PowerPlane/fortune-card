// The I2C master, as much of megaTinyCore's Wire as the firmware uses.
// The other end is the tag model in ../sim.cpp.

#pragma once

#include <stddef.h>
#include <stdint.h>

class TwoWire {
  public:
    void begin();
    void end();
    void setClock(uint32_t hz);
    void usePullups();
    void beginTransmission(uint8_t address);
    size_t write(uint8_t byte);
    uint8_t endTransmission(bool send_stop = true);
    uint8_t requestFrom(uint8_t address, uint8_t quantity);
    int available();
    int read();
};

extern TwoWire Wire;
