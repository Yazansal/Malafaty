"""Malafaty commands for local files in GNOME Files."""

import json
import subprocess
from pathlib import Path

import gi

gi.require_version("Nautilus", "4.0")
from gi.repository import GObject, Nautilus

MENU = json.loads(Path("/usr/share/malafaty-v3/shell-menu.json").read_text(encoding="utf-8"))


class MalafatyV3Menu(GObject.GObject, Nautilus.MenuProvider):
    @staticmethod
    def activate(_item, args, paths):
        subprocess.Popen(["/usr/bin/malafaty", *args, "--", *paths], start_new_session=True)

    def get_file_items(self, files):
        paths = [file.get_location().get_path() for file in files if not file.is_directory()]
        if not paths or len(paths) != len(files) or any(path is None for path in paths):
            return []
        formats = [MENU["formats"].get(Path(path).suffix.lower().lstrip("."), []) for path in paths]
        if not all(formats):
            return []
        opening = Nautilus.MenuItem(name="MalafatyV3::open", label="Open with Malafaty")
        opening.connect("activate", self.activate, ["--open"], paths)
        conversion = Nautilus.MenuItem(name="MalafatyV3::convert", label="Convert to")
        submenu = Nautilus.Menu()
        for target in formats[0]:
            if all(target in options for options in formats[1:]):
                item = Nautilus.MenuItem(name=f"MalafatyV3::convert::{target}", label=MENU["titles"][target])
                item.connect("activate", self.activate, ["--convert", target], paths)
                submenu.append_item(item)
        conversion.set_submenu(submenu)
        return [opening, conversion]
