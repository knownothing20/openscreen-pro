#pragma once
#include <d3d11.h>
#include <wrl/client.h>
#include <atomic>
#include <mutex>
#include <thread>
#include "crop_layout.h"

namespace crop {
struct Options {
    std::atomic<bool> border{true};
    std::atomic<bool> preview{false};
};
class Monitor {
public:
    Monitor(Options& options, const std::atomic<bool>& paused, HWND target, Box frame,
            Box area, const std::string& reference);
    ~Monitor();
    void sample(ID3D11DeviceContext* context, ID3D11Texture2D* frame);
private:
    void run();
    static LRESULT CALLBACK procedure(HWND, UINT, WPARAM, LPARAM);
    Options& options_;
    const std::atomic<bool>& paused_;
    HWND target_;
    Box frame_, area_;
    LayoutGuard guard_;
    std::atomic<bool> quit_{false}, warning_{false}, dirty_{false};
    std::thread ui_;
    int width_, height_;
    POINT drag_{};
    std::mutex lock_;
    std::vector<uint32_t> pixels_, next_;
    Microsoft::WRL::ComPtr<ID3D11Texture2D> staging_;
    ULONGLONG due_ = 0;
    bool pending_ = false;
};
}
