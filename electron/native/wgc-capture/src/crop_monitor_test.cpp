#include "crop_layout.h"
#include <iostream>
#define CHECK(expr) if (!(expr)) { std::cerr << "Failure at " << __LINE__ << ": " #expr << "\n"; return 1; }
int main() {
    constexpr int pitch = 672, w = 640, h = 400;
    std::vector<uint32_t> image(pitch * h, 0x202020);
    auto signature = [&] { return crop::layout(reinterpret_cast<uint8_t*>(image.data()), pitch * 4, w, h); };
    CHECK(signature() == "v1");
    for (int y = 80; y < 145; ++y)
        for (int x = 60; x < 460; x += 7) image[y*pitch+x] = 0xffffff;
    CHECK(signature() == "v1");
    for (int y = 0; y < h; ++y) image[y*pitch+112] = 0x303030;
    CHECK(signature() == "v1,112");
    for (int y = 0; y < h; ++y) image[y*pitch+492] = 0x303030;
    CHECK(signature() == "v1,112,492");
    CHECK(!crop::changed("v1,113,496", signature()));
    CHECK(crop::changed("v1,112", signature()));
    CHECK(crop::changed("v1,95,492", signature()));
    crop::LayoutGuard guard{"v1"};
    CHECK(!guard.update(signature()));
    CHECK(!guard.update("v1"));
    CHECK(!guard.update(signature()));
    CHECK(guard.update(signature()) && guard.warning);
    CHECK(!guard.update("v1"));
    CHECK(guard.update("v1") && !guard.warning);
    uint32_t pixels[4]{};
    image[12*pitch+31] = 1;
    image[12*pitch+63] = 2;
    image[44*pitch+31] = 3;
    image[44*pitch+63] = 4;
    crop::thumbnail(reinterpret_cast<uint8_t*>(image.data()), pitch * 4, {31,12,64,64}, pixels, 2, 2);
    CHECK(pixels[0]==1 && pixels[1]==2 && pixels[2]==3 && pixels[3]==4);
    std::cout << "Crop layout, debounce and padded BGRA crop tests passed\n";
}
