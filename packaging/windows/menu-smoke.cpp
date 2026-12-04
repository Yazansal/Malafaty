#include <windows.h>
#include <shobjidl.h>
#include <shlobj.h>
#include <wrl/client.h>
#include <cstdio>
#include <cwchar>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
const CLSID commandId = {0x913dec7d, 0x0865, 0x4f45, {0xac, 0x96, 0x1e, 0x18, 0x83, 0x91, 0xb1, 0x63}};
using FactoryProc = HRESULT (WINAPI *)(REFCLSID, REFIID, void**);

int inspectClassicMenu(const wchar_t* path) {
    PIDLIST_ABSOLUTE item = nullptr;
    if (FAILED(SHParseDisplayName(path, nullptr, &item, 0, nullptr))) return 20;
    ComPtr<IShellFolder> folder;
    PCUITEMID_CHILD child = nullptr;
    auto status = SHBindToParent(item, IID_PPV_ARGS(&folder), &child);
    ComPtr<IContextMenu> context;
    if (SUCCEEDED(status)) status = folder->GetUIObjectOf(nullptr, 1, &child, IID_IContextMenu, nullptr,
                                                         reinterpret_cast<void**>(context.GetAddressOf()));
    CoTaskMemFree(item);
    if (FAILED(status)) return 21;
    HMENU menu = CreatePopupMenu();
    if (!menu) return 22;
    status = context->QueryContextMenu(menu, 0, 1, 0x7fff, CMF_NORMAL);
    int found = 0;
    for (int i = 0; SUCCEEDED(status) && i < GetMenuItemCount(menu); ++i) {
        wchar_t name[256]{};
        GetMenuStringW(menu, i, name, ARRAYSIZE(name), MF_BYPOSITION);
        if (std::wstring(name).find(L"Malafaty") != std::wstring::npos ||
            std::wstring(name).find(L"\u0645\u0644\u0641\u0627\u062A\u064A") != std::wstring::npos) ++found;
    }
    DestroyMenu(menu);
    if (found == 1) std::puts("Windows Shell enumerated Malafaty in the classic file context menu.");
    else std::fprintf(stderr, "Expected one Malafaty entry in the classic file context menu, found %d.\n", found);
    return found == 1 ? 0 : 23;
}

int inspectOpenWith(const wchar_t* extension) {
    ComPtr<IEnumAssocHandlers> handlers;
    if (FAILED(SHAssocEnumHandlers(extension, ASSOC_FILTER_NONE, &handlers))) return 24;
    for (ComPtr<IAssocHandler> handler; handlers->Next(1, &handler, nullptr) == S_OK; handler.Reset()) {
        PWSTR label = nullptr;
        if (FAILED(handler->GetUIName(&label)) || !label) continue;
        const bool found = std::wstring(label).find(L"Malafaty") != std::wstring::npos ||
                           std::wstring(label).find(L"\u0645\u0644\u0641\u0627\u062A\u064A") != std::wstring::npos;
        CoTaskMemFree(label);
        if (found) {
            std::puts("Windows Shell enumerated Malafaty among the Open with apps.");
            return 0;
        }
    }
    return 25;
}

int wmain(int argc, wchar_t** argv) {
    if (argc == 3 && (std::wstring(argv[1]) == L"--classic" || std::wstring(argv[1]) == L"--open-with")) {
        if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 3;
        const auto result = std::wstring(argv[1]) == L"--classic" ? inspectClassicMenu(argv[2]) : inspectOpenWith(argv[2]);
        CoUninitialize();
        return result;
    }
    if (argc < 4) return 2;
    const bool inspectOnly = std::wstring(argv[1]) == L"--inspect-leaf";
    if (inspectOnly) { ++argv; --argc; if (argc < 4) return 2; }
    if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 3;
    ComPtr<IExplorerCommand> root;
    if (std::wstring(argv[1]) == L"--registered") {
        const auto status = CoCreateInstance(commandId, nullptr, CLSCTX_LOCAL_SERVER | CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&root));
        if (FAILED(status)) { std::fwprintf(stderr, L"Activation failed: %08lx\n", static_cast<unsigned long>(status)); return 4; }
    } else {
        const auto dll = LoadLibraryW(argv[1]);
        if (!dll) { std::fwprintf(stderr, L"LoadLibrary failed: %lu\n", GetLastError()); return 4; }
        const auto factoryFn = reinterpret_cast<FactoryProc>(GetProcAddress(dll, "DllGetClassObject"));
        ComPtr<IClassFactory> factory;
        if (!factoryFn || FAILED(factoryFn(commandId, IID_PPV_ARGS(&factory))) ||
            FAILED(factory->CreateInstance(nullptr, IID_PPV_ARGS(&root)))) return 5;
    }
    std::vector<PIDLIST_ABSOLUTE> ids;
    std::vector<PCIDLIST_ABSOLUTE> items;
    for (int i = 3; i < argc; ++i) {
        PIDLIST_ABSOLUTE id = nullptr;
        if (FAILED(SHParseDisplayName(argv[i], nullptr, &id, 0, nullptr))) return 6;
        ids.push_back(id);
        items.push_back(id);
    }
    ComPtr<IShellItemArray> selection;
    if (FAILED(SHCreateShellItemArrayFromIDLists(static_cast<UINT>(items.size()), items.data(), &selection))) return 7;
    for (const auto id : ids) CoTaskMemFree(id);
    EXPCMDSTATE state = ECS_DISABLED;
    if (FAILED(root->GetState(selection.Get(), TRUE, &state)) || state != ECS_ENABLED) return 8;
    PWSTR title = nullptr;
    if (FAILED(root->GetTitle(selection.Get(), &title))) return 9;
    const std::wstring menuTitle(title);
    CoTaskMemFree(title);
    if (menuTitle.find(L"Malafaty") == std::wstring::npos && menuTitle.find(L"\u0645\u0644\u0641\u0627\u062A\u064A") == std::wstring::npos) return 10;
    ComPtr<IEnumExplorerCommand> commands;
    if (FAILED(root->EnumSubCommands(&commands))) return 11;
    for (ComPtr<IExplorerCommand> command; commands->Next(1, &command, nullptr) == S_OK; command.Reset()) {
        PWSTR label = nullptr;
        if (FAILED(command->GetTitle(selection.Get(), &label))) return 12;
        const bool desired = std::wstring(label).find(argv[2]) != std::wstring::npos;
        CoTaskMemFree(label);
        if (desired) {
            if (inspectOnly) {
                EXPCMDFLAGS flags{};
                if (FAILED(command->GetFlags(&flags)) || (flags & ECF_HASSUBCOMMANDS)) return 15;
                std::printf("More formats is an actionable Explorer command.\n");
                return 0;
            }
            const auto status = command->Invoke(selection.Get(), nullptr);
            if (FAILED(status)) { std::fwprintf(stderr, L"Command failed: %08lx\n", static_cast<unsigned long>(status)); return 13; }
            std::printf("Native IExplorerCommand accepted and invoked the shell selection.\n");
            return 0;
        }
    }
    return 14;
}
