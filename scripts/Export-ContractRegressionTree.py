"""Export current tracked bytes plus visible untracked files; never delete or stage.

Usage: python scripts/Export-ContractRegressionTree.py ABSOLUTE_EXTERNAL_DIRECTORY
Install declared dependencies in the export before running regression commands.
"""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
target = Path(sys.argv[1]).resolve()
if not target.is_absolute() or target == root or root in target.parents:
    raise SystemExit('Choose a new directory outside the repository.')
target.mkdir(parents=True, exist_ok=False)

def git(*args):
    return subprocess.check_output(['git', *args], cwd=root)

names = set(git('ls-files', '-z').split(b'\0'))
names.update(git('ls-files', '--others', '--exclude-standard', '-z').split(b'\0'))
manifest = []
for encoded in sorted(names):
    if not encoded:
        continue
    name = encoded.decode('utf-8')
    source = root / name
    destination = target / name
    if not source.is_file() or source.is_symlink():
        raise SystemExit(f'Inspect missing or symbolic input before export: {name}')
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if hashlib.sha256(destination.read_bytes()).hexdigest() != digest:
        raise SystemExit(f'Copy integrity failed: {name}')
    manifest.append(dict(path=name, size=source.stat().st_size, sha256=digest))

(target.parent / (target.name + '-manifest.json')).write_text(
    json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'Exported {len(manifest)} files to {target}')
