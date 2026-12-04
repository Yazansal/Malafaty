#include <windows.h>
#include <shobjidl.h>
#include <shlwapi.h>
#include <wrl/client.h>

#include <algorithm>
#include <atomic>
#include <cwctype>
#include <memory>
#include <mutex>
#include <new>
#include <sstream>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

using Microsoft::WRL::ComPtr;
namespace {
const CLSID commandId = {0x913dec7d, 0x0865, 0x4f45, {0xac, 0x96, 0x1e, 0x18, 0x83, 0x91, 0xb1, 0x63}};
std::atomic<long> liveObjects{0};
HMODULE module;

struct Lifetime {
    Lifetime() { ++liveObjects; }
    ~Lifetime() { --liveObjects; }
};
struct Entry {
    std::wstring id, label, icon, group;
    size_t minimum = 1;
    bool separator = false;
};
struct Catalog {
    std::wstring title = L"Malafaty";
    std::wstring more = L"More formats";
    std::wstring advanced = L"Advanced options";
    std::unordered_map<std::wstring, std::vector<Entry>> routes;
};
using Paths = std::vector<std::wstring>;

std::wstring setting(const wchar_t* key) {
    const DWORD size = GetEnvironmentVariableW(key, nullptr, 0);
    if (!size || size > 32768) return {};
    std::wstring value(size, L'\0');
    const auto read = GetEnvironmentVariableW(key, value.data(), size);
    if (!read || read >= size) return {};
    value.resize(read);
    return value;
}
std::wstring programFolder() {
    std::wstring path(32768, L'\0');
    const auto size = GetModuleFileNameW(module, path.data(), static_cast<DWORD>(path.size()));
    if (!size || size == path.size()) return {};
    path.resize(size);
    return path.substr(0, path.find_last_of(L'\\'));
}
bool localPath(const std::wstring& path) {
    return path.size() >= 3 && path[1] == L':' && path[2] == L'\\';
}
std::wstring catalogPath() {
    auto root = setting(L"OFFLINE_CONVERTER_HOME");
    if (!localPath(root)) {
        root = setting(L"LOCALAPPDATA");
        if (!localPath(root)) return {};
        root += L"\\OfflineConverter\\data";
    }
    return root + L"\\explorer-menu.tsv";
}
std::vector<std::wstring> columns(const std::wstring& line) {
    std::vector<std::wstring> result;
    std::wistringstream reader(line);
    for (std::wstring field; std::getline(reader, field, L'\t');) result.push_back(std::move(field));
    return result;
}
std::shared_ptr<const Catalog> readCatalog() {
    static std::mutex lock;
    static std::wstring previousPath;
    static FILETIME previousTime{};
    static std::shared_ptr<const Catalog> previous;
    const auto path = catalogPath();
    WIN32_FILE_ATTRIBUTE_DATA attributes{};
    std::lock_guard guard(lock);
    if (path.empty() || !GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &attributes) ||
        attributes.nFileSizeHigh || attributes.nFileSizeLow == 0 || attributes.nFileSizeLow > 2 * 1024 * 1024) return {};
    if (previous && previousPath == path && CompareFileTime(&previousTime, &attributes.ftLastWriteTime) == 0) return previous;

    std::string data(attributes.nFileSizeLow, '\0');
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                              nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return {};
    DWORD bytes = 0;
    const auto ok = ReadFile(file, data.data(), static_cast<DWORD>(data.size()), &bytes, nullptr);
    CloseHandle(file);
    if (!ok || bytes != data.size()) return {};
    const auto length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, data.data(), bytes, nullptr, 0);
    if (!length) return {};
    std::wstring wide(length, L'\0');
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, data.data(), bytes, wide.data(), length);
    auto result = std::make_shared<Catalog>();
    std::wistringstream reader(wide);
    for (std::wstring line; std::getline(reader, line);) {
        const auto fields = columns(line);
        if (fields.size() == 4 && fields[0] == L"labels") {
            result->title = fields[1];
            result->more = fields[2];
            result->advanced = fields[3];
        } else if (fields.size() == 7 && fields[0] == L"route") {
            const auto& id = fields[2];
            if (id.find_first_not_of(L"abcdefghijklmnopqrstuvwxyz0123456789-") != std::wstring::npos) continue;
            const auto minimum = fields[6] == L"2" ? 2u : 1u;
            result->routes[fields[1]].push_back({id, fields[3], fields[4], fields[5], minimum});
        }
    }
    previousPath = path;
    previousTime = attributes.ftLastWriteTime;
    previous = result;
    return result;
}
Paths selection(IShellItemArray* items) {
    Paths result;
    DWORD count = 0;
    if (!items || FAILED(items->GetCount(&count)) || count == 0 || count > 64) return result;
    for (DWORD index = 0; index < count; ++index) {
        ComPtr<IShellItem> item;
        SFGAOF attributes = 0;
        if (FAILED(items->GetItemAt(index, &item)) ||
            FAILED(item->GetAttributes(SFGAO_FILESYSTEM | SFGAO_FOLDER, &attributes)) ||
            !(attributes & SFGAO_FILESYSTEM) || (attributes & SFGAO_FOLDER)) return {};
        PWSTR raw = nullptr;
        if (FAILED(item->GetDisplayName(SIGDN_FILESYSPATH, &raw))) return {};
        std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> holder(raw, CoTaskMemFree);
        std::wstring path(raw);
        if (!localPath(path)) return {};
        result.push_back(std::move(path));
    }
    return result;
}
const std::vector<Entry>& forPath(const Catalog& catalog, const std::wstring& path) {
    static const std::vector<Entry> empty;
    const auto name = path.substr(path.find_last_of(L'\\') + 1);
    const auto dot = name.find_last_of(L'.');
    auto ext = dot == std::wstring::npos ? L"*" : name.substr(dot + 1);
    std::transform(ext.begin(), ext.end(), ext.begin(), [](wchar_t ch) { return static_cast<wchar_t>(std::towlower(ch)); });
    auto match = catalog.routes.find(ext);
    if (match == catalog.routes.end()) match = catalog.routes.find(L"*");
    return match == catalog.routes.end() ? empty : match->second;
}
std::vector<Entry> available(const Catalog& catalog, const Paths& paths) {
    if (paths.empty()) return {};
    auto result = forPath(catalog, paths.front());
    result.erase(std::remove_if(result.begin(), result.end(), [&](const Entry& entry) {
        if (entry.minimum > paths.size()) return true;
        return std::any_of(paths.begin() + 1, paths.end(), [&](const auto& path) {
            const auto& candidates = forPath(catalog, path);
            return std::none_of(candidates.begin(), candidates.end(), [&](const Entry& candidate) { return entry.id == candidate.id; });
        });
    }), result.end());
    return result;
}
std::wstring quote(const std::wstring& value) {
    std::wstring result = L"\"";
    size_t slashes = 0;
    for (const wchar_t ch : value) {
        if (ch == L'\\') { ++slashes; continue; }
        result.append(ch == L'"' ? 2 * slashes + 1 : slashes, L'\\');
        result.push_back(ch);
        slashes = 0;
    }
    result.append(2 * slashes, L'\\');
    result.push_back(L'"');
    return result;
}
HRESULT launch(const std::wstring& target, const Paths& paths) {
    const auto folder = programFolder();
    if (folder.empty() || paths.empty()) return E_INVALIDARG;
    const auto executable = folder + L"\\MalafatyShell.exe";
    auto arguments = quote(executable);
    if (target == L"more") arguments += L" formats --";
    else if (target.empty() || target == L"advanced") arguments += L" advanced --";
    else arguments += L" submit-shell --to " + quote(target) + L" --";
    for (const auto& path : paths) arguments += L" " + quote(path);
    if (arguments.size() >= 32767) return HRESULT_FROM_WIN32(ERROR_FILENAME_EXCED_RANGE);
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION process{};
    if (!CreateProcessW(executable.c_str(), arguments.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                        nullptr, folder.c_str(), &startup, &process)) return HRESULT_FROM_WIN32(GetLastError());
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return S_OK;
}
std::wstring iconName(const Entry& entry) {
    if (entry.icon.find(L"image") != std::wstring::npos) return L"shell32.dll,143";
    if (entry.icon.find(L"audio") != std::wstring::npos) return L"shell32.dll,137";
    if (entry.icon.find(L"video") != std::wstring::npos) return L"shell32.dll,116";
    if (entry.icon.find(L"package") != std::wstring::npos) return L"shell32.dll,165";
    return L"shell32.dll,1";
}

class Command;
class CommandList final : public IEnumExplorerCommand {
    Lifetime lifetime;
    std::atomic<ULONG> refs{1};
    std::vector<ComPtr<IExplorerCommand>> commands;
    ULONG position = 0;
public:
    CommandList(std::vector<ComPtr<IExplorerCommand>> entries, ULONG start = 0)
        : commands(std::move(entries)), position(start) {}
    IFACEMETHODIMP QueryInterface(REFIID iid, void** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        if (iid != IID_IUnknown && iid != IID_IEnumExplorerCommand) return E_NOINTERFACE;
        *result = static_cast<IEnumExplorerCommand*>(this);
        AddRef();
        return S_OK;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override { return ++refs; }
    IFACEMETHODIMP_(ULONG) Release() override { const auto remaining = --refs; if (!remaining) delete this; return remaining; }
    IFACEMETHODIMP Next(ULONG count, IExplorerCommand** entries, ULONG* fetched) override {
        if (!entries || (!fetched && count != 1)) return E_POINTER;
        ULONG actual = 0;
        while (actual < count && position < commands.size()) {
            entries[actual] = commands[position++].Get();
            entries[actual++]->AddRef();
        }
        if (fetched) *fetched = actual;
        return actual == count ? S_OK : S_FALSE;
    }
    IFACEMETHODIMP Skip(ULONG count) override {
        const auto amount = std::min<size_t>(count, commands.size() - position);
        position += static_cast<ULONG>(amount);
        return amount == count ? S_OK : S_FALSE;
    }
    IFACEMETHODIMP Reset() override { position = 0; return S_OK; }
    IFACEMETHODIMP Clone(IEnumExplorerCommand** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        try { *result = new CommandList(commands, position); return S_OK; } catch (...) { return E_OUTOFMEMORY; }
    }
};

class Command final : public IExplorerCommand {
    Lifetime lifetime;
    std::atomic<ULONG> refs{1};
    Entry entry;
    bool root;
    Paths paths;
    std::shared_ptr<const Catalog> catalog;

    void update(IShellItemArray* items) {
        if (!root || !items) return;
        paths = selection(items);
        catalog = readCatalog();
    }
    static ComPtr<IExplorerCommand> child(Entry entry, Paths paths) {
        ComPtr<IExplorerCommand> result;
        result.Attach(new Command(std::move(entry), std::move(paths)));
        return result;
    }

public:
    Command() : root(true) {}
    Command(Entry value, Paths selected)
        : entry(std::move(value)), root(false), paths(std::move(selected)) {}
    IFACEMETHODIMP QueryInterface(REFIID iid, void** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        if (iid != IID_IUnknown && iid != IID_IExplorerCommand) return E_NOINTERFACE;
        *result = static_cast<IExplorerCommand*>(this);
        AddRef();
        return S_OK;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override { return ++refs; }
    IFACEMETHODIMP_(ULONG) Release() override { const auto remaining = --refs; if (!remaining) delete this; return remaining; }
    IFACEMETHODIMP GetTitle(IShellItemArray* items, PWSTR* title) override {
        try {
            update(items);
            if (!root) return SHStrDupW(entry.label.c_str(), title);
            return SHStrDupW(catalog ? catalog->title.c_str() : L"Malafaty", title);
        } catch (...) { return E_FAIL; }
    }
    IFACEMETHODIMP GetIcon(IShellItemArray*, PWSTR* icon) override {
        try {
            const auto source = (root || entry.id == L"more") ? programFolder() + L"\\Malafaty.ico" : iconName(entry);
            return SHStrDupW(source.c_str(), icon);
        } catch (...) { return E_FAIL; }
    }
    IFACEMETHODIMP GetToolTip(IShellItemArray*, PWSTR* tip) override { *tip = nullptr; return E_NOTIMPL; }
    IFACEMETHODIMP GetCanonicalName(GUID* id) override { *id = root ? commandId : GUID_NULL; return S_OK; }
    IFACEMETHODIMP GetState(IShellItemArray* items, BOOL, EXPCMDSTATE* state) override {
        *state = ECS_HIDDEN;
        try {
            update(items);
            if (!root || (catalog && !available(*catalog, paths).empty())) *state = ECS_ENABLED;
            return S_OK;
        } catch (...) { return E_FAIL; }
    }
    IFACEMETHODIMP Invoke(IShellItemArray* items, IBindCtx*) override {
        try { return launch(entry.id, items ? selection(items) : paths); }
        catch (...) { return E_FAIL; }
    }
    IFACEMETHODIMP GetFlags(EXPCMDFLAGS* flags) override {
        *flags = root ? ECF_HASSUBCOMMANDS : ECF_DEFAULT;
        if (entry.separator) *flags = static_cast<EXPCMDFLAGS>(*flags | ECF_SEPARATORBEFORE);
        return S_OK;
    }
    IFACEMETHODIMP EnumSubCommands(IEnumExplorerCommand** result) override {
        *result = nullptr;
        if (!root || !catalog) return E_NOTIMPL;
        try {
            std::vector<ComPtr<IExplorerCommand>> commands;
            bool firstTool = true;
            for (auto item : available(*catalog, paths)) {
                if (item.group == L"more") continue;
                if (item.group == L"tool" && firstTool) { item.separator = true; firstTool = false; }
                commands.push_back(child(std::move(item), paths));
            }
            // Explorer supports one submenu level. Open the desktop picker
            // for the full list using the same selected shell items.
            commands.push_back(child({L"more", catalog->more + L"\u2026", L"", L"", 1, true}, paths));
            commands.push_back(child({L"advanced", catalog->advanced, L"", L""}, paths));
            *result = new CommandList(std::move(commands));
            return S_OK;
        } catch (...) { return E_OUTOFMEMORY; }
    }
};

class Factory final : public IClassFactory {
    Lifetime lifetime;
    std::atomic<ULONG> refs{1};
public:
    IFACEMETHODIMP QueryInterface(REFIID iid, void** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        if (iid != IID_IUnknown && iid != IID_IClassFactory) return E_NOINTERFACE;
        *result = static_cast<IClassFactory*>(this);
        AddRef();
        return S_OK;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override { return ++refs; }
    IFACEMETHODIMP_(ULONG) Release() override { const auto remaining = --refs; if (!remaining) delete this; return remaining; }
    IFACEMETHODIMP CreateInstance(IUnknown* outer, REFIID iid, void** result) override {
        if (!result) return E_POINTER;
        *result = nullptr;
        if (outer) return CLASS_E_NOAGGREGATION;
        auto object = new (std::nothrow) Command();
        if (!object) return E_OUTOFMEMORY;
        const auto status = object->QueryInterface(iid, result);
        object->Release();
        return status;
    }
    IFACEMETHODIMP LockServer(BOOL lock) override { if (lock) ++liveObjects; else --liveObjects; return S_OK; }
};
}

BOOL WINAPI DllMain(HMODULE dll, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) module = dll;
    return TRUE;
}
extern "C" HRESULT WINAPI DllGetClassObject(REFCLSID id, REFIID iid, void** result) {
    if (!result) return E_POINTER;
    *result = nullptr;
    if (id != commandId) return CLASS_E_CLASSNOTAVAILABLE;
    auto factory = new (std::nothrow) Factory();
    if (!factory) return E_OUTOFMEMORY;
    const auto status = factory->QueryInterface(iid, result);
    factory->Release();
    return status;
}
extern "C" HRESULT WINAPI DllCanUnloadNow() { return liveObjects == 0 ? S_OK : S_FALSE; }
