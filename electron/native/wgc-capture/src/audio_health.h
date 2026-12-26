#pragma once
#include <cstdint>

// Count emitted frames, not wall time: pausing a take must not trigger an alert.
// Empty loopback packets are normal during silence, not proof of a lost device.
class AudioHealth {
public:
    enum class Change { None, Quiet, Missing, Recovered };
    Change observe(uint32_t frames, uint32_t rate, bool packets, bool audible, bool mic) {
        if (audible) {
            quiet_ = missing_ = 0;
            active_ += frames;
            if (warned_ && active_ >= rate / 4) {
                warned_ = false;
                return Change::Recovered;
            }
        } else {
            active_ = 0;
            quiet_ += frames;
            missing_ = packets ? 0 : missing_ + frames;
            if (!warned_ && (quiet_ >= 8ULL * rate || (mic && missing_ >= 3ULL * rate))) {
                warned_ = true;
                return mic && missing_ >= 3ULL * rate ? Change::Missing : Change::Quiet;
            }
        }
        return Change::None;
    }
private:
    uint64_t quiet_ = 0, missing_ = 0, active_ = 0;
    bool warned_ = false;
};
