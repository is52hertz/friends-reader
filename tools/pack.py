"""Packs the extension for someone else to load unpacked: python3 tools/pack.py [folder, ~/Downloads if not given]

What the last commit holds of the extension's own files (as listed here; the Safari project lists
the same ones), with install.txt beside them. Refuses to write over a package that is there.
"""
import io
import json
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

FILES = '''background.js builtin.js content.css content.js fonts icons labels.js manifest.json options.css options.html options.js
pdf-text.js pdf-content.js pdf-export.js pdfjs pdflib popup.css popup.html popup.js reader.css reader.html reader.js ui.css welcome.css welcome.html welcome.js'''.split()

root = Path(__file__).resolve().parent.parent
held = subprocess.run(['git', '-C', root, 'archive', 'HEAD', *FILES], capture_output=True, check=True).stdout
with tarfile.open(fileobj=io.BytesIO(held)) as tar:
    files = {item.name: tar.extractfile(item).read() for item in tar if item.isfile()}
version = json.loads(files['manifest.json'])['version']
out = Path(sys.argv[1] if len(sys.argv) > 1 else '~/Downloads').expanduser() / f'friends-reader-{version}.zip'
guide = (root / 'tools/install.txt').read_text(encoding='utf-8').replace('{version}', version)
with zipfile.ZipFile(out, 'x', zipfile.ZIP_DEFLATED) as pack:
    pack.writestr('安装说明.txt', '\ufeff' + guide.replace('\n', '\r\n'))  # (as Windows' Notepad likes it)
    for name, data in files.items():
        pack.writestr(f'friends-reader/{name}', data)
print(out)
