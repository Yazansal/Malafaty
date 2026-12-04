"""Nautilus 4 menu provider. Menu construction only reads a per-user cache."""

import json
import os
import shutil
import subprocess
from pathlib import Path

import gi

gi.require_version("Nautilus", "4.0")
from gi.repository import GObject, Nautilus


class OfflineConverterMenu(GObject.GObject, Nautilus.MenuProvider):
    def __init__(self):
        super().__init__()
        self._stamp = None
        self._menu = {}

    def _catalog(self):
        state = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state")
        override = os.environ.get("OFFLINE_CONVERTER_HOME")
        root = Path(override) if override and Path(override).is_absolute() else state / "offline-converter"
        catalog = root / "menus.json"
        try:
            stat = catalog.stat()
            stamp = (catalog, stat.st_mtime_ns, stat.st_size)
            if stamp != self._stamp:
                self._menu = json.loads(catalog.read_text(encoding="utf-8"))
                self._stamp = stamp
            return self._menu
        except (OSError, ValueError):
            return {}

    def get_file_items(self, files):
        if not files or len(files) > 64:
            return []
        data = self._catalog()
        binary = shutil.which("offline-converter")
        if not data or not binary:
            return []
        paths = [file.get_location().get_path() for file in files if not file.is_directory()]
        if len(paths) != len(files) or any(path is None for path in paths):
            return []
        language = data.get("language", "en")
        sources = data["sources"]
        aliases = {ext: source for source in sources.values() for ext in source["extensions"]}
        mime_sources = {source["mime"]: source for source in sources.values() if source.get("mime")}
        first, *rest = [
            (aliases.get(Path(path).suffix.lower().lstrip("."))
             or mime_sources.get(file.get_mime_type())
             or sources["unknown"])["entries"]
            for path, file in zip(paths, files)
        ]
        common = set.intersection({action["id"] for action in first},
                                  *({action["id"] for action in group} for group in rest))
        actions = [action for action in first if action["id"] in common and action.get("minimum", 1) <= len(paths)]
        if not actions:
            return []
        root = Nautilus.MenuItem(name="OfflineConverter::convert", label=data["title"][language],
                                 icon="document-save-as")
        submenu = Nautilus.Menu()
        more = Nautilus.Menu()
        have_more = False
        for action in actions:
            item = Nautilus.MenuItem(name="OfflineConverter::" + action["id"],
                                     label=action[language], icon=action["icon"],
                                     tip=action.get("warning", ""))
            item.connect("activate", self._submit, binary, ["submit-shell", "--to", action["id"], "--", *paths])
            if action["group"] == "more":
                more.append_item(item)
                have_more = True
            else:
                submenu.append_item(item)
        if have_more:
            node = Nautilus.MenuItem(name="OfflineConverter::more", label=data["more"][language])
            node.set_submenu(more)
            submenu.append_item(node)
        advanced = Nautilus.MenuItem(name="OfflineConverter::advanced",
                                     label=data["advanced"][language], icon="preferences-system")
        advanced.connect("activate", self._submit, binary, ["advanced", "--", *paths])
        submenu.append_item(advanced)
        root.set_submenu(submenu)
        return [root]

    @staticmethod
    def _submit(_item, binary, args):
        subprocess.Popen([binary, *args], start_new_session=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
