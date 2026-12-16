#pragma once

#include <stdint.h>

constexpr uint8_t SLEEP_MODE_IDLE     = 0x00;
constexpr uint8_t SLEEP_MODE_STANDBY  = 0x02;
constexpr uint8_t SLEEP_MODE_PWR_DOWN = 0x04;

void set_sleep_mode(uint8_t mode);
void sleep_enable();
void sleep_disable();
void sleep_cpu();
