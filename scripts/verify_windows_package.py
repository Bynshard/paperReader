"""CI release gate: validate the produced ZIP, ASAR and native Windows binaries."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import struct
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'artifacts/validation/windows'


def windows_x64(data):
    if data[:2] != b'MZ' or len(data) < 64:
        return False
    offset = struct.unpack_from('<I', data, 0x3c)[0]
    return data[offset:offset+4] == b'PE\0\0' and struct.unpack_from('<H', data, offset+4)[0] == 0x8664


def main():
    manifest = json.loads((ROOT / 'release/manifest-windows.json').read_text(encoding='utf-8'))
    archive = Path(manifest['archive']); digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != manifest['sha256'] or manifest['platform'] != 'win32':
        raise RuntimeError('Windows archive checksum or platform mismatch')
    prefix = 'Moonlight-win32-x64/'
    with zipfile.ZipFile(archive) as package:
        for name in package.namelist():
            p = PurePosixPath(name)
            if p.is_absolute() or '..' in p.parts or not name.startswith(prefix):
                raise RuntimeError('Unsafe archive member: ' + name)
        required = ['moonlight.exe', 'resources/app.asar', 'resources/bin/moonlight-core.exe',
                    'resources/bin/rclone.exe', 'resources/bin/codex-app-server.exe',
                    'resources/bin/babeldoc/babeldoc.exe', 'resources/bin/babeldoc/babeldoc_cli.py',
                    'resources/bin/babeldoc/runtime/python.exe',
                    'resources/bin/babeldoc/runtime/Lib/site-packages/babeldoc/main.py', 'README.md']
        for name in required:
            data = package.read(prefix + name)
            if name.endswith('.exe') and not windows_x64(data):
                raise RuntimeError('Not a Windows x64 executable: ' + name)
        records = json.loads(package.read(prefix + 'resources/bin/SOURCES.json'))
        for record in records:
            data = package.read(prefix + 'resources/bin/' + record['binary'])
            if hashlib.sha256(data).hexdigest() != record['binary_sha256']:
                if not os.environ.get('MOONLIGHT_SIGN_PFX') or (
                    record['binary'] != 'rclone.exe' and os.environ.get('MOONLIGHT_SIGN_ALL') != '1'
                ):
                    raise RuntimeError('Bundled executable checksum mismatch')
                signed = Path(manifest['directory']) / 'resources' / 'bin' / record['binary']
                if signed.read_bytes() != data:
                    raise RuntimeError('Signed runtime differs between ZIP and package')
                subprocess.run([os.environ['MOONLIGHT_SIGNTOOL'], 'verify', '/pa', '/tw', str(signed)], check=True)
    directory = Path(manifest['directory'])
    core = subprocess.check_output([str(directory/'resources/bin/moonlight-core.exe'), '--version'], text=True, encoding='utf-8', timeout=20).strip()
    rclone = subprocess.check_output([str(directory/'resources/bin/rclone.exe'), '--version'], text=True, encoding='utf-8', timeout=20).splitlines()[0]
    babeldoc_exe = directory/'resources/bin/babeldoc/babeldoc.exe'
    babeldoc_version = subprocess.check_output([str(babeldoc_exe), '--version'], text=True, encoding='utf-8', timeout=120).strip()
    if '0.6.2' not in babeldoc_version:
        raise RuntimeError('Bundled BabelDOC version mismatch: ' + babeldoc_version)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT/'package.json').write_text(json.dumps(dict(completed=True, archive=str(archive),
        sha256=digest, core=core, rclone=rclone, babeldoc=babeldoc_version, members_checked=required), indent=2), encoding='utf-8')
    print('Verified Windows ZIP and bundled native executables (BabelDOC included)')


if __name__ == '__main__':
    main()
