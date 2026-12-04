"""GTK application indicator for KDE and indicator-enabled GNOME sessions."""
import json
import subprocess
import sys
import threading
from pathlib import Path

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("AyatanaAppIndicator3", "0.1")
from gi.repository import AyatanaAppIndicator3 as AppIndicator, Gio, GLib, Gtk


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

    def text(english, arabic_text):
        return arabic_text if arabic else english

    def show_dialog(title, message, action=None):
        dialog = Gtk.MessageDialog(message_type=Gtk.MessageType.QUESTION if action else Gtk.MessageType.INFO,
                                   buttons=Gtk.ButtonsType.NONE, text=title)
        dialog.format_secondary_text(message)
        if action:
            dialog.add_button(text("Skip", "تخطٍ"), Gtk.ResponseType.CANCEL)
            dialog.add_button(action, Gtk.ResponseType.ACCEPT)
            dialog.set_default_response(Gtk.ResponseType.CANCEL)
        else:
            dialog.add_button(text("Close", "إغلاق"), Gtk.ResponseType.CLOSE)
        response = dialog.run()
        dialog.destroy()
        return response == Gtk.ResponseType.ACCEPT

    def maintain(args, updating):
        if app.maintenance_active:
            return
        app.maintenance_active = True

        def complete(error):
            app.maintenance_active = False
            if error:
                show_dialog(text("Malafaty could not finish", "تعذّر إكمال العملية"), error)
            elif updating:
                show_dialog(text("Malafaty was updated", "تم تحديث ملفاتي"),
                            text("Open Malafaty again to use the new version.", "افتح ملفاتي مجدداً لاستخدام الإصدار الجديد."))
                app.quit()
            else:
                app.quit()
            return GLib.SOURCE_REMOVE

        def run():
            try:
                result = subprocess.run([executable, *args], stdin=subprocess.DEVNULL,
                                        capture_output=True, text=True, timeout=735, check=False)
                error = (result.stderr.strip() or "Package maintenance failed.") if result.returncode else None
            except (OSError, subprocess.TimeoutExpired) as exc:
                error = str(exc)
            GLib.idle_add(complete, error)

        threading.Thread(target=run, daemon=True).start()

    def confirm_update(version):
        if not app.maintenance_active and show_dialog(
            text(f"Malafaty {version} is available", f"الإصدار {version} من ملفاتي متاح"),
            text("Download the verified Fedora update from GitHub and install it?",
                 "هل تريد تنزيل تحديث فيدورا من GitHub وتثبيته؟"), text("Update", "تحديث")
        ):
            maintain(("updates", "apply", version), True)
        return GLib.SOURCE_REMOVE

    def check_updates():
        try:
            result = subprocess.run([executable, "updates", "check"], capture_output=True, text=True,
                                    stdin=subprocess.DEVNULL, timeout=10, check=True)
            version = json.loads(result.stdout).get("version")
        except (OSError, ValueError, subprocess.SubprocessError):
            return
        if version:
            GLib.idle_add(confirm_update, version)

    def uninstall():
        if not app.maintenance_active and show_dialog(
            text("Uninstall Malafaty?", "إزالة تثبيت ملفاتي؟"),
            text("Your files, conversion history, and libraries will be kept.",
                 "ستبقى ملفاتك وسجل التحويل والمكتبات."), text("Uninstall", "إزالة التثبيت")
        ):
            maintain(("uninstall", "--yes"), False)

    def activate(_app):
        if hasattr(app, "indicator"):
            spawn("advanced")
            return
        app.hold()
        app.maintenance_active = False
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
            ("Uninstall Malafaty", "إزالة تثبيت ملفاتي", uninstall),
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
        threading.Thread(target=check_updates, daemon=True).start()

    app.connect("activate", activate)
    return app.run([sys.argv[0]])


if __name__ == "__main__":
    sys.exit(main())
