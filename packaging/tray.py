"""GTK application indicator for KDE and indicator-enabled GNOME sessions."""
import json
import subprocess
import sys
from pathlib import Path

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("AyatanaAppIndicator3", "0.1")
from gi.repository import AyatanaAppIndicator3 as AppIndicator, Gio, Gtk


def main():
    executable = sys.argv[1]
    root = Path(sys.argv[2])
    try:
        language = json.loads((root / "settings.json").read_text(encoding="utf-8")).get("language")
    except (OSError, ValueError):
        language = "en"
    arabic = language == "ar"
    app = Gtk.Application(application_id="org.offlineconverter.OfflineConverter",
                          flags=Gio.ApplicationFlags.FLAGS_NONE)

    def spawn(*args):
        subprocess.Popen([executable, *args], start_new_session=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def activate(_app):
        if hasattr(app, "indicator"):
            spawn("advanced")
            return
        app.hold()
        indicator = AppIndicator.Indicator.new(
            "offline-converter", "malafaty", AppIndicator.IndicatorCategory.APPLICATION_STATUS
        )
        menu = Gtk.Menu()
        actions = [
            ("Convert files", "تحويل الملفات", lambda: spawn("advanced")),
            ("PDF toolbox", "أدوات PDF", lambda: spawn("toolbox")),
            ("Conversion history", "سجل التحويل", lambda: spawn("history-ui")),
            ("Conversion engines", "محركات التحويل", lambda: spawn("engines-ui")),
            ("Preferences", "التفضيلات", lambda: spawn("preferences-ui")),
            ("Exit", "خروج", app.quit),
        ]
        for en, ar, action in actions:
            item = Gtk.MenuItem(label=ar if arabic else en)
            item.connect("activate", lambda _item, callback=action: callback())
            menu.append(item)
        menu.show_all()
        indicator.set_menu(menu)
        indicator.set_status(AppIndicator.IndicatorStatus.ACTIVE)
        app.indicator = indicator

    app.connect("activate", activate)
    return app.run([sys.argv[0]])


if __name__ == "__main__":
    sys.exit(main())
