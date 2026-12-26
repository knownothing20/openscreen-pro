#pragma once
#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <string>
#include <vector>

namespace crop {
// A divider survives most of the window height. Ignore short edges in text,
// header buttons and scrollbars. Persist only x positions, never pixel values.
inline std::string layout(const uint8_t* data, size_t pitch, int width, int height) {
    struct Edge { int x, score; };
    std::vector<Edge> edges;
    const int margin = std::max(24, width / 24);
    for (int x = margin; x < width - margin; ++x) {
        int hits = 0;
        for (int row = 0; row < 48; ++row) {
            const auto* p = data + size_t((row + 6) * int64_t(height) / 60) * pitch + x * 4;
            int contrast = 0;
            for (int c = 0; c < 3; ++c)
                contrast = std::max(contrast, std::abs(p[c] - p[c - 4]));
            if (contrast >= 6) ++hits;
            if (row + 1 - hits > 12) break;
        }
        if (hits < 36) continue;
        if (!edges.empty() && x - edges.back().x <= 8) {
            if (hits > edges.back().score) edges.back() = {x, hits};
        } else {
            edges.push_back({x, hits});
        }
    }
    std::stable_sort(edges.begin(), edges.end(), [](Edge a, Edge b) { return a.score > b.score; });
    if (edges.size() > 8) edges.resize(8);
    std::sort(edges.begin(), edges.end(), [](Edge a, Edge b) { return a.x < b.x; });
    std::string result = "v1";
    for (const auto& edge : edges) result += "," + std::to_string(edge.x);
    return result;
}

inline bool changed(const std::string& a, const std::string& b) {
    if (a.empty() || b.empty()) return false;
    size_t i = 0, j = 0;
    for (;;) {
        i = a.find(',', i);
        j = b.find(',', j);
        if (i == std::string::npos || j == std::string::npos) return i != j;
        if (std::abs(std::strtoll(a.c_str() + ++i, nullptr, 10) -
                     std::strtoll(b.c_str() + ++j, nullptr, 10)) > 6) return true;
    }
}

struct LayoutGuard {
    std::string reference;
    bool warning = false;
    int streak = 0;
    bool update(const std::string& current) {
        if (reference.empty()) reference = current;
        if (changed(reference, current) == warning) { streak = 0; return false; }
        if (++streak < 2) return false;
        streak = 0;
        warning = !warning;
        return true;
    }
};

struct Box { int x, y, w, h; };
inline void thumbnail(const uint8_t* data, size_t pitch, Box box, uint32_t* pixels, int w, int h) {
    for (int y = 0; y < h; ++y) {
        const auto* row = reinterpret_cast<const uint32_t*>(data + size_t(box.y + y * int64_t(box.h) / h) * pitch);
        for (int x = 0; x < w; ++x)
            *pixels++ = row[box.x + x * int64_t(box.w) / w];
    }
}
} // namespace crop
