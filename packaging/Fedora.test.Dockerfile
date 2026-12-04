FROM fedora:44
RUN dnf -y --setopt=install_weak_deps=False install \
        golang python3 python3-pip python3-gobject gtk3 nautilus-python \
        libayatana-appindicator-gtk3 libnotify zenity libreoffice-writer \
        libreoffice-calc libreoffice-impress tesseract tesseract-langpack-eng \
        tesseract-langpack-ara poppler-utils pandoc \
        dejavu-sans-fonts fonttools rpm desktop-file-utils \
    && dnf clean all
RUN python3 -m venv /opt/converter-test \
    && /opt/converter-test/bin/python -m pip install --disable-pip-version-check \
        --only-binary=:all: pypdf pypdfium2 python-docx python-pptx openpyxl \
        pillow pdfplumber reportlab fonttools pyarrow
ENV OFFLINE_CONVERTER_TEST_PYTHON=/opt/converter-test/bin/python
RUN /opt/converter-test/bin/python -m pip install --disable-pip-version-check \
        --only-binary=:all: trimesh cadquery-ocp-novtk
