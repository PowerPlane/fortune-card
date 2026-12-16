#include "card/claim.h"

#include <Arduino.h>
#include <string.h>

#include "card_identity.h"
#include "config.h"
#include "drivers/ndef.h"
#include "ndef_record.h"
#include "card/provision.h"
#include "secrets.h"

// ── arming ───────────────────────────────────────────────────────────────

static bool write_claim(uint16_t counter) {
    char hex[CARD_COUNTER_LEN + 1];
    char token[CARD_TOKEN_LEN + 1];
    card_counter_hex(counter, hex);
    card_token(FIRMWARE_SECRET, provision_serial(), counter, token);

    // The counter first. If the token write fails after it, the tag carries
    // a counter with a signature that does not match, and the server
    // refuses it — which is the correct outcome for a half-written arm.
    if (!ndef_write_span(NDEF_COUNTER_OFFSET, (const uint8_t *)hex, CARD_COUNTER_LEN)) {
        return false;
    }
    return ndef_write_span(NDEF_TOKEN_OFFSET, (const uint8_t *)token, CARD_TOKEN_LEN);
}

bool claim_arm() {
    if (!provision_ok()) return false;

    // Persisted BEFORE anything reaches the tag. The other order can hand
    // out a counter that the card forgets across a power cycle and then
    // re-issues, which the server sees as a replay and refuses — leaving a
    // card that armed once and never works again.
    const uint16_t counter = provision_bump_counter();
    if (counter == 0) return false;

    return write_claim(counter);
}

bool claim_disarm() {
    if (!provision_ok()) return false;
    // Counter 0 is what every card ships with and the one value the server
    // never accepts, so it is the natural "not armed". The signature is
    // rewritten to match rather than left stale — a valid signature over an
    // unusable counter is easier to reason about than a broken one.
    return write_claim(0);
}
