#include "crop_monitor.h"
#include <iostream>
#include <dwmapi.h>

namespace crop {
Monitor::Monitor(Options& options, const std::atomic<bool>& paused, HWND target,
                 Box frame, Box area, const std::string& reference)
    : options_(options), paused_(paused), target_(target), frame_(frame), area_(area), guard_{reference} {
    const double scale = std::min(352.0 / area.w, 220.0 / area.h);
    width_ = std::max(1, int(area.w * scale));
    height_ = std::max(1, int(area.h * scale));
    pixels_.resize(width_ * height_);
    next_.resize(width_ * height_);
    ui_ = std::thread([this] { run(); });
}

Monitor::~Monitor() {
    quit_ = true;
    if (ui_.joinable()) ui_.join();
}

// Called only by the video writer. Never wait for a GPU readback or hold a WGC
// frame on behalf of the preview. Desktop regions need no idle readback.
void Monitor::sample(ID3D11DeviceContext* context, ID3D11Texture2D* frame) {
    const auto now = GetTickCount64();
    if (!pending_) {
        if ((!target_ && !options_.preview) || now < due_) return;
        due_ = now + (options_.preview ? 166 : 550);
        if (!staging_) {
            D3D11_TEXTURE2D_DESC desc{};
            frame->GetDesc(&desc);
            if (desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM ||
                int(desc.Width) < frame_.w || int(desc.Height) < frame_.h) return;
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = desc.MiscFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            Microsoft::WRL::ComPtr<ID3D11Device> device;
            context->GetDevice(&device);
            if (FAILED(device->CreateTexture2D(&desc, nullptr, &staging_))) return;
        }
        context->CopyResource(staging_.Get(), frame);
        pending_ = true;
        return;
    }
    D3D11_MAPPED_SUBRESOURCE view{};
    const auto hr = context->Map(staging_.Get(), 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &view);
    if (hr == DXGI_ERROR_WAS_STILL_DRAWING) return;
    pending_ = false;
    if (FAILED(hr)) return;
    const auto* bytes = static_cast<const uint8_t*>(view.pData);
    bool notify = false;
    if (target_) notify = guard_.update(layout(bytes, view.RowPitch, frame_.w, frame_.h));
    const bool preview = options_.preview.load();
    if (preview) thumbnail(bytes, view.RowPitch, area_, next_.data(), width_, height_);
    context->Unmap(staging_.Get(), 0);
    if (notify) {
        warning_ = guard_.warning;
        std::cout << (guard_.warning ? "crop-layout:changed\n" : "crop-layout:restored\n") << std::flush;
    }
    if (preview && lock_.try_lock()) {
        pixels_.swap(next_);
        lock_.unlock();
        dirty_ = true;
    }
}

LRESULT CALLBACK Monitor::procedure(HWND win, UINT msg, WPARAM wp, LPARAM lp) {
    auto* self = reinterpret_cast<Monitor*>(GetWindowLongPtrW(win, GWLP_USERDATA));
    if (!self) return DefWindowProcW(win, msg, wp, lp);
    const bool border = (GetWindowLongPtrW(win, GWL_EXSTYLE) & WS_EX_TRANSPARENT) != 0;
    switch (msg) {
    case WM_MOUSEACTIVATE: return MA_NOACTIVATE;
    case WM_NCHITTEST: return border ? HTTRANSPARENT : HTCLIENT;
    case WM_LBUTTONDOWN:
        self->drag_ = {short(LOWORD(lp)), short(HIWORD(lp))};
        SetCapture(win);
        return 0;
    case WM_MOUSEMOVE:
        if (GetCapture() == win && (wp & MK_LBUTTON)) {
            POINT pt{};
            GetCursorPos(&pt);
            SetWindowPos(win, nullptr, pt.x - self->drag_.x, pt.y - self->drag_.y, 0, 0,
                         SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER);
        }
        return 0;
    case WM_LBUTTONUP:
        if (GetCapture() == win) ReleaseCapture();
        return 0;
    case WM_CLOSE: return 0;
    case WM_PAINT: {
        PAINTSTRUCT ps{};
        auto dc = BeginPaint(win, &ps);
        RECT rect{};
        GetClientRect(win, &rect);
        SetDCBrushColor(dc, self->warning_ || self->paused_ ? RGB(251,191,36) : RGB(244,63,84));
        const auto brush = static_cast<HBRUSH>(GetStockObject(DC_BRUSH));
        if (border) FillRect(dc, &rect, brush);
        else {
            FrameRect(dc, &rect, brush);
            InflateRect(&rect, -1, -1);
            FrameRect(dc, &rect, brush);
            BITMAPINFO info{};
            info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
            info.bmiHeader.biWidth = self->width_;
            info.bmiHeader.biHeight = -self->height_;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            std::lock_guard<std::mutex> hold(self->lock_);
            SetDIBitsToDevice(dc, 2, 2, self->width_, self->height_, 0, 0, 0, self->height_,
                              self->pixels_.data(), &info, DIB_RGB_COLORS);
        }
        EndPaint(win, &ps);
        return 0;
    }
    }
    return DefWindowProcW(win, msg, wp, lp);
}

void Monitor::run() {
    WNDCLASSW wc{};
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpfnWndProc = procedure;
    wc.lpszClassName = L"OpenScreen.CropMonitor";
    wc.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32646));
    if (!RegisterClassW(&wc)) return;
    constexpr DWORD flags = WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
    auto create = [&](DWORD extra, int x, int y, int w, int h) -> HWND {
        auto win = CreateWindowExW(flags | extra, wc.lpszClassName, L"", WS_POPUP,
            x, y, w, h, nullptr, nullptr, wc.hInstance, nullptr);
        if (!win) return nullptr;
        SetWindowLongPtrW(win, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(this));
        // On desktop captures do not show overlays if capture exclusion fails.
        if (!SetWindowDisplayAffinity(win, 0x11) && !target_) {
            DestroyWindow(win);
            return nullptr;
        }
        return win;
    };
    const int w = area_.w, h = area_.h;
    HWND ring = create(WS_EX_LAYERED | WS_EX_TRANSPARENT, 0, 0, w, h);
    if (ring) {
        auto outer = CreateRectRgn(0, 0, w, h);
        auto inner = CreateRectRgn(2, 2, w-2, h-2);
        if (!outer || !inner || CombineRgn(outer, outer, inner, RGN_DIFF) == ERROR ||
            !SetLayeredWindowAttributes(ring, 0, 245, LWA_ALPHA) || !SetWindowRgn(ring, outer, FALSE)) {
            if (outer) DeleteObject(outer);
            DestroyWindow(ring);
            ring = nullptr;
        }
        if (inner) DeleteObject(inner);
    }
    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    const auto display = target_ ? MonitorFromWindow(target_, MONITOR_DEFAULTTONEAREST)
        : MonitorFromPoint({frame_.x, frame_.y}, MONITOR_DEFAULTTONEAREST);
    GetMonitorInfoW(display, &mi);
    HWND preview = create(WS_EX_TOPMOST, mi.rcWork.right-width_-28, mi.rcWork.top+24, width_+4, height_+4);
    bool yellow = false;
    while (!quit_) {
        MSG msg{};
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&msg);
        const bool color = paused_ || warning_;
        if (color != yellow) {
            yellow = color;
            if (ring) InvalidateRect(ring, nullptr, FALSE);
            if (preview) InvalidateRect(preview, nullptr, FALSE);
        }
        if (preview) {
            if (!options_.preview) {
                if (IsWindowVisible(preview)) ShowWindow(preview, SW_HIDE);
            } else if (dirty_.exchange(false)) {
                if (!IsWindowVisible(preview)) ShowWindow(preview, SW_SHOWNOACTIVATE);
                InvalidateRect(preview, nullptr, FALSE);
            }
        }
        if (ring) {
            RECT bounds{frame_.x, frame_.y, frame_.x + frame_.w, frame_.y + frame_.h};
            bool visible = options_.border;
            HWND after = HWND_TOPMOST;
            if (target_ && visible) {
                DWORD cloaked = 0;
                DwmGetWindowAttribute(target_, DWMWA_CLOAKED, &cloaked, sizeof(cloaked));
                visible = !cloaked && IsWindowVisible(target_) && !IsIconic(target_) &&
                    GetWindowRect(target_, &bounds);
                RECT dwm{};
                if (SUCCEEDED(DwmGetWindowAttribute(target_, DWMWA_EXTENDED_FRAME_BOUNDS, &dwm, sizeof(dwm)))
                    && dwm.right-dwm.left == frame_.w && dwm.bottom-dwm.top == frame_.h) bounds = dwm;
                // Put the border directly above its window so foreground apps
                // occlude both. Never bring the target to the foreground.
                after = GetWindow(target_, GW_HWNDPREV);
                if (after == ring) after = GetWindow(ring, GW_HWNDPREV);
                const bool topmost = (GetWindowLongPtrW(target_, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0;
                if (topmost && !after) after = HWND_TOPMOST;
                if (!topmost && (!after || (GetWindowLongPtrW(after, GWL_EXSTYLE) & WS_EX_TOPMOST))) {
                    if (GetWindowLongPtrW(ring, GWL_EXSTYLE) & WS_EX_TOPMOST)
                        SetWindowPos(ring, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
                    after = HWND_TOP;
                }
            }
            if (visible) {
                const int x = bounds.left + area_.x, y = bounds.top + area_.y;
                RECT prev{};
                GetWindowRect(ring, &prev);
                if (!IsWindowVisible(ring) || prev.left != x || prev.top != y ||
                    (target_ && GetWindow(target_, GW_HWNDPREV) != ring))
                    SetWindowPos(ring, after, x, y, 0, 0, SWP_SHOWWINDOW | SWP_NOSIZE |
                                 SWP_NOACTIVATE | SWP_NOOWNERZORDER);
            } else if (IsWindowVisible(ring)) ShowWindow(ring, SW_HIDE);
        }
        MsgWaitForMultipleObjects(0, nullptr, FALSE, 40, QS_ALLINPUT);
    }
    if (preview) DestroyWindow(preview);
    if (ring) DestroyWindow(ring);
    UnregisterClassW(wc.lpszClassName, wc.hInstance);
}
} // namespace crop
