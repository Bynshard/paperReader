"""Produce an unpackable Chrome/Edge connector ZIP without app credentials."""
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'browser-extension'
FILES = ['manifest.json', 'background.js', 'extract.js', 'popup.html', 'popup.js', 'popup.css']


def main():
    manifest = json.loads((SOURCE / 'manifest.json').read_text(encoding='utf-8'))
    output = ROOT / 'release' / f"Moonlight-Connector-{manifest['version']}.zip"
    output.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name in FILES:
            archive.write(SOURCE / name, name)
    with zipfile.ZipFile(output) as archive:
        assert set(archive.namelist()) == set(FILES)
        assert json.loads(archive.read('manifest.json'))['manifest_version'] == 3
    print(output)


if __name__ == '__main__':
    main()
