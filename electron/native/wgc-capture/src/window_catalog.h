#pragma once
#include <windows.h>
#include <dwmapi.h>
#include <appmodel.h>
#include <string>
#include <vector>

namespace catalog {
struct Entry {
    DWORD handle;
    DWORD pid;
    std::wstring title;
    std::wstring app;
    bool minimized;
    bool auxiliary = false;
};

inline std::wstring executable(DWORD pid) {
    const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return {};
    // In recent packaged Codex builds the UI executable and the caption
    // are both ChatGPT. Only the package identifies the host unambiguously.
    wchar_t family[PACKAGE_FAMILY_NAME_MAX_LENGTH + 1]{};
    UINT32 size = ARRAYSIZE(family);
    const bool codex = GetPackageFamilyName(process, &size, family) == ERROR_SUCCESS &&
        !_wcsicmp(family, L"OpenAI.Codex_2p2nqsd0c76g0");
    wchar_t path[4096]{};
    DWORD count = ARRAYSIZE(path);
    const bool ok = QueryFullProcessImageNameW(process, 0, path, &count) != FALSE;
    CloseHandle(process);
    if (!ok) return {};
    const std::wstring full(path, count);
    // An unpackaged launch from WindowsApps may lack a package token.
    if (codex || (full.find(L"\\WindowsApps\\OpenAI.Codex_") != std::wstring::npos &&
        full.find(L"__2p2nqsd0c76g0\\app\\ChatGPT.exe") != std::wstring::npos)) return L"Codex";
    auto name = full.substr(full.find_last_of(L"\\/") + 1);
    if (name.size() > 4 && !_wcsicmp(name.c_str() + name.size() - 4, L".exe"))
        name.resize(name.size() - 4);
    return name;
}

inline bool excluded(HWND win) {
    DWORD cloaked = 0, affinity = 0;
    return !IsWindowVisible(win) || win == GetShellWindow() ||
        (SUCCEEDED(DwmGetWindowAttribute(win, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked) ||
        (GetWindowDisplayAffinity(win, &affinity) && affinity != WDA_NONE);
}

// Enumerate top-level HWNDs, including frameless apps and windows with no
// caption. Never activate, restore, or send synchronous messages to other apps.
inline BOOL CALLBACK collect(HWND win, LPARAM arg) {
    auto& entries = *reinterpret_cast<std::vector<Entry>*>(arg);
    DWORD pid = 0;
    RECT r{};
    if (!GetWindowThreadProcessId(win, &pid) || !pid || !IsWindowVisible(win)) return TRUE;
    const auto style = GetWindowLongPtrW(win, GWL_EXSTYLE);
    const bool tool = !(style & WS_EX_APPWINDOW) && (style & WS_EX_TOOLWINDOW);
    if (excluded(win) || (tool && (style & WS_EX_NOACTIVATE)) ||
        !GetWindowRect(win, &r) || r.right <= r.left || r.bottom <= r.top) {
        // A tray message sink can still appear in Electron's list. Suppress it
        // in both inventories, without collecting the text of excluded windows.
        entries.push_back({HandleToULong(win), pid, {}, {}, false, true});
        return TRUE;
    }
    if (tool || (!(style & WS_EX_APPWINDOW) && (style & WS_EX_NOACTIVATE))) return TRUE;
    wchar_t cls[128]{};
    GetClassNameW(win, cls, ARRAYSIZE(cls));
    for (const auto* skip : {L"Progman", L"WorkerW", L"Shell_TrayWnd", L"Shell_SecondaryTrayWnd",
                             L"#32768", L"tooltips_class32", L"Windows.UI.Core.CoreWindow"})
        if (!wcscmp(skip, cls)) return TRUE;
    wchar_t caption[1024]{};
    GetWindowTextW(win, caption, ARRAYSIZE(caption));
    if (!caption[0] && (GetWindow(win, GW_OWNER) || r.right-r.left < 80 || r.bottom-r.top < 48))
        return TRUE;
    auto app = executable(pid);
    if (!caption[0] && app.empty()) return TRUE;
    for (auto& c : caption) if (c && c < 32) c = L' ';
    entries.push_back({HandleToULong(win), pid, caption, app, IsIconic(win) != FALSE});
    return TRUE;
}
} // namespace catalog
