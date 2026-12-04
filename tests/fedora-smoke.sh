#!/usr/bin/env bash
set -euo pipefail

package=/project/dist/malafaty-0.6.0-1.x86_64.rpm
rpm -qp --qf '%{NAME} %{VERSION} %{ARCH}\n' "$package"
rpm -i "$package"
rpm -V malafaty
malafaty version

mkdir -p /tmp/converter-home /tmp/converter-data /tmp/converter-fixtures
export OFFLINE_CONVERTER_HOME=/tmp/converter-home
export XDG_DATA_HOME=/tmp/converter-data
offline-converter settings engine python "$OFFLINE_CONVERTER_TEST_PYTHON"
offline-converter settings notifications off
offline-converter integrate
test -f /usr/share/nautilus-python/extensions/offline_converter.py
desktop-file-validate /usr/share/applications/org.offlineconverter.OfflineConverter.desktop
grep -Fx 'Exec=offline-converter toolbox' /usr/share/applications/org.offlineconverter.OfflineConverter.desktop
test -f "$XDG_DATA_HOME/kio/servicemenus/offline-converter-pdf-favorite.desktop"
grep -F 'submit-shell --to watermark' "$XDG_DATA_HOME/kio/servicemenus/offline-converter-pdf-tool.desktop"
python3 -c 'import ast, pathlib; ast.parse(pathlib.Path("/usr/share/nautilus-python/extensions/offline_converter.py").read_text())'
python3 -c 'import ast, pathlib; ast.parse(pathlib.Path("/usr/share/offline-converter/tray.py").read_text())'

printf '%s\n' 'Fedora fixture' > /tmp/converter-fixtures/source.txt
offline-converter convert --to html --wait -- /tmp/converter-fixtures/source.txt
grep -F 'Fedora fixture' /tmp/converter-fixtures/source.html

mkdir -p /tmp/converter-source/tests
cp /project/*.go /project/go.mod /project/engine_adapter.py /project/pdf_word.py /tmp/converter-source/
cp /project/tests/fixtures.py /tmp/converter-source/tests/
cd /tmp/converter-source
go test -v -timeout 8m .
offline-converter uninstall --yes
test ! -e "$OFFLINE_CONVERTER_HOME/menus.json"
test -z "$(find "$XDG_DATA_HOME/kio/servicemenus" -type f -print -quit)"
test ! -e /usr/bin/offline-converter
test ! -e /usr/share/nautilus-python/extensions/offline_converter.py
test -f /tmp/converter-fixtures/source.html
test -f "$OFFLINE_CONVERTER_HOME/settings.json"
printf '%s\n' 'Verified Fedora RPM installation, offline conversion, menu cleanup and removal.'
