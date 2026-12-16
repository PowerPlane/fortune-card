#pragma once

void cli();
void sei();

// An interrupt handler is an ordinary function here; the model calls it
// when the interrupt would fire.
#define ISR(vector, ...) extern "C" void vector(void); void vector(void)
