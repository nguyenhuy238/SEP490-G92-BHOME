"""Read-only verification plus cleanup reports. Does not delete or change the index."""
import collections
import csv
import hashlib
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/repository-cleanup'
read = lambda p: json.loads(Path(p).read_text(encoding='utf-8-sig'))


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def csv_write(name, rows):
    with (OUT / name).open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0])); writer.writeheader(); writer.writerows(rows)


info = read(OUT / 'BEFORE_AND_ARCHIVE.json')
archive = Path(info['archive'])
assert sha(archive) == info['archiveSha256']
manifest = read(OUT / 'ARCHIVE_MANIFEST.json')
missing, altered = [], []
for entry in manifest:
    path = ROOT / entry['path']
    if not path.exists():
        missing.append(entry['path'])
    elif sha(path) != entry['sha256']:
        altered.append(entry['path'])
assert not missing and altered == ['.gitignore'], (missing, altered)
source_before = read(OUT / 'SOURCE_AND_TEST_BEFORE.json')
source_changed = [p for p, digest in source_before.items() if not (ROOT / p).exists() or sha(ROOT / p) != digest]
assert not source_changed
assert hashlib.sha256(git('ls-files', '--stage', '-z')).hexdigest() == (OUT / 'INDEX_ENTRIES_BEFORE.sha256').read_text().strip()
assert git('diff', '--cached', '--name-only') == b''

keep = list(csv.DictReader((OUT / 'RETAINED_DEPENDENCIES.csv').open(encoding='utf-8-sig')))
assert all((ROOT / row['path']).is_file() for row in keep)
ignored_keep = subprocess.run(['git', 'check-ignore', '--no-index', '--stdin'], cwd=ROOT,
    input=('\n'.join(r['path'] for r in keep) + '\n').encode(), stdout=subprocess.PIPE).stdout
assert not ignored_keep, ignored_keep.decode()
originals = read(ROOT / 'docs/contract-template-final-acceptance/evidence/original-manifest.json')
for case in originals:
    assert sha(Path(case['selectedPath'])).lower() == case['baselineSha256'].lower()
assert len(originals) == 30
for path in [ROOT / 'src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates' / name
             for name in ['main-standard-v1.docx', 'holding-standard-v1.docx']]:
    assert path.is_file()

verification = archive.parent / 'cleanup-verification'
tests = {}
ns = {'t': 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'}
for kind in ['unit', 'integration']:
    trx = next((verification / kind).glob('*.trx'))
    counts = ET.parse(trx).find('.//t:Counters', ns).attrib
    assert counts['failed'] == '0' and counts['notExecuted'] == '0'
    tests[kind] = dict(passed=int(counts['passed']), failed=int(counts['failed']), skipped=int(counts['notExecuted']), evidence=str(trx))
ui = read(verification / 'owner-ui-tests.json')
assert ui['numFailedTests'] == 0
tests['ownerUi'] = dict(passed=ui['numPassedTests'], failed=ui['numFailedTests'], skipped=ui['numPendingTests'], evidence=str(verification / 'owner-ui-tests.json'))
build_bytes = (verification / 'owner-build.log').read_bytes()
build_log = build_bytes.decode('utf-16' if build_bytes[:2] in [b'\xff\xfe', b'\xfe\xff'] else 'utf-8-sig', errors='replace')
assert 'built in' in build_log
verification_manifest = [dict(path=p.relative_to(verification).as_posix(), size=p.stat().st_size, sha256=sha(p))
                         for p in verification.rglob('*') if p.is_file()]
(archive.parent / 'cleanup-verification-manifest.json').write_text(json.dumps(verification_manifest, ensure_ascii=False, indent=2), encoding='utf-8')

before = list(csv.DictReader((OUT / 'WORKTREE_BEFORE.csv').open(encoding='utf-8-sig')))
for name in ['WORKTREE_AFTER.csv', 'DIRECTORY_COMPARISON.csv', 'FINAL_SUMMARY.json', 'README.md']:
    if not (OUT / name).exists():
        (OUT / name).write_text('', encoding='utf-8')
raw = git('status', '--porcelain=v1', '-z', '--untracked-files=all')
after = [dict(status=item[:2].decode(), path=item[3:].decode('utf-8'), size=(ROOT / item[3:].decode('utf-8')).stat().st_size)
         for item in raw.split(b'\0') if item]
after_paths = {r['path'] for r in after}
hidden = [r for r in before if r['status'] == '??' and r['path'] not in after_paths]
assert len(hidden) == 1914 and all(r['category'] in 'DEF' for r in hidden)
assert all(r['path'] in after_paths for r in before if r['category'] == 'G')
csv_write('WORKTREE_AFTER.csv', after)
directories = collections.defaultdict(lambda: dict(beforeFiles=0, beforeBytes=0, afterFiles=0, afterBytes=0))
for period, data in [('before', before), ('after', after)]:
    for row in data:
        directory = '/'.join(row['path'].split('/')[:2])
        directories[directory][period + 'Files'] += 1
        directories[directory][period + 'Bytes'] += int(row['size'])
csv_write('DIRECTORY_COMPARISON.csv', [dict(directory=key, **value) for key, value in sorted(directories.items())])
removed = read(OUT / 'REMOVED_OVERBROAD_RULES.json')
rules = (OUT / 'PROPOSED_IGNORE_RULES.txt').read_text(encoding='utf-8').splitlines()
initial_test_code = [r for r in before if r['category'] == 'B' and Path(r['path']).suffix in ['.cs', '.ts', '.tsx', '.mjs', '.py', '.ps1', '.sql']]
newly_visible_prior = [r for r in after if r['path'] not in {b['path'] for b in before} and
                       not r['path'].startswith('docs/repository-cleanup/') and
                       r['path'] not in ['.gitignore', 'scripts/Prepare-RepositoryCleanup.py', 'scripts/Verify-RepositoryCleanup.py']]
summary = dict(beforeFiles=len(before), beforeStatuses=info['statuses'], beforeGroups=info['categories'],
    initialProductionSourceFiles=info['categories']['A']['files'], initialTestGroupFiles=info['categories']['B']['files'],
    initialTestCodeAndScriptFiles=len(initial_test_code), initialDocumentationAndMetadataFiles=info['categories']['C']['files'],
    initialGeneratedAndEvidenceAndIntermediateFiles=sum(info['categories'][g]['files'] for g in 'DEF'),
    newlyIgnoredInitialFiles=len(hidden), newlyIgnoredBytes=sum(int(r['size']) for r in hidden), afterFiles=len(after),
    afterStatuses=dict(collections.Counter(r['status'] for r in after)), restoredVisibilityToPriorInputs=len(newly_visible_prior),
    archive=str(archive), archiveBytes=info['archiveBytes'], archiveSha256=info['archiveSha256'], archivedFiles=len(manifest),
    originalBytes=info['archivedOriginalBytes'], verifiedAllArchiveEntriesBySha256=True, filesMissing=missing,
    changedExistingFiles=altered, sourceAndTestFilesChecked=len(source_before), sourceAndTestFilesChanged=source_changed,
    retainedDependencyFilesChecked=len(keep), originalDocxChecked=30, indexEntriesUnchanged=True, stagedFilesBefore=0, stagedFilesAfter=0,
    deletedFiles=0, ignoredUnknownGroupG=0, tests=tests, ownerBuild='PASS', dotnetBuild='PASS via Release test builds',
    ruleLines=len(rules), effectiveRuleLines=len([r for r in rules if r and not r.startswith('#')]), removedOldRules=removed,
    verificationFolder=str(verification), verificationManifest=str(archive.parent / 'cleanup-verification-manifest.json'),
    noDeletion=True, noUntracking=True, noCommit=True, noPush=True)
(OUT / 'FINAL_SUMMARY.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
text = f'''# Repository cleanup — audit, backup và giảm Git Changes

Ngày 09/12/2026, nhánh `{info['branch']}`. Hoàn tất audit và ignore generated **untracked** artifacts; không xóa file, không untrack/unstage, không commit/push. Mọi file gốc vẫn ở đúng vị trí trên đĩa.

## Kết quả

- Trước: **{len(before):,} file** = 40 modified tracked + 2.571 untracked; staged 0, deleted 0.
- Phân loại A/B/C/D/E/F/G: **26 / 326 / 335 / 216 / 1.646 / 52 / 10**. A là source production thay đổi thực tế; B gồm **{len(initial_test_code)} file test code/script** và frozen fixtures/datasets; C gồm Markdown/CSV cùng catalog, manifest và aggregate JSON cần giữ. Đây là số file của working tree ban đầu, không phải toàn bộ source repository.
- **1.914 file** D/E/F trước đây đang hiện được ignore, tổng **{summary['newlyIgnoredBytes'] / 1048576:.2f} MiB**. Không ignore nhóm G.
- Còn **{len(after):,} file** = {summary['afterStatuses'].get(' M', 0)} modified tracked + {summary['afterStatuses'].get('??', 0)} untracked; staged/deleted vẫn 0. Số còn lại đã tính `.gitignore`, hồ sơ cleanup, hai script cleanup và các đầu vào cũ được trả lại visibility.
- Khôi phục visibility cho **{len(newly_visible_prior)} file cũ** từng bị ignore, thay vì giấu test/fixture để giảm số đếm. Không có thay đổi nghiệp vụ.

`WORKTREE_BEFORE.csv`, `WORKTREE_AFTER.csv`, `DIRECTORY_COMPARISON.csv` thống kê path/status/size, số file và dung lượng theo thư mục. `FINAL_SUMMARY.json` chứa số liệu máy đọc. Không lấy số thư mục rút gọn của `git status` thay số file đầy đủ; audit dùng `--untracked-files=all` và `git ls-files`.

## Archive đã xác minh

Archive nằm **ngoài repository**:

`{archive}`

- **{info['archiveBytes']:,} bytes ({info['archiveBytes'] / 1048576:.2f} MiB)**; **{len(manifest):,} file**, tổng input **{info['archivedOriginalBytes'] / 1048576:.2f} MiB**.
- Giữ đường dẫn tương đối repository; có evidence Tasks 1–6, evidence cũ đã ignore, screenshot/PDF/HTTP JSON/log/TRX, original fixtures và snapshot của các working changes ban đầu.
- Kiểm ZIP đọc được/CRC và **từng size/SHA256** đối chiếu manifest; không chỉ kiểm tên entry. SHA256 ZIP: `{info['archiveSha256']}`.
- `ARCHIVE_MANIFEST.json` trong repository, `manifest.json` cạnh ZIP và `_backup_metadata/manifest.json` trong ZIP chứa path/size/SHA256. ZIP còn lưu raw binary diff và staged diff cùng status trước cleanup. Không thu `.tools` hoặc credential configuration.
- Lượt lấy raw diff đầu bị textconv DOCM hiện có của Git từ chối định dạng; đã tiếp tục hoàn tất cùng ZIP bằng `--no-textconv --no-ext-diff`, sau đó xác minh lại mọi entry. Không áp dụng ignore trước khi xác minh thành công.

**Không commit ZIP. Không đề xuất xóa bản trên đĩa trong lần này.** Nếu cần mở ảnh/PDF từ một checkout khác, lấy đúng entry trong ZIP theo đường dẫn báo cáo, kiểm manifest hash; chỉ khôi phục evidence cần thiết. Không extract toàn bộ ZIP đè vào repository vì ZIP cũng chứa snapshot source/working changes cũ. Các liên kết evidence trong báo cáo cũ vẫn hoạt động ở working tree hiện tại vì file không bị di chuyển hoặc xóa.

## Rule ignore và dependencies

Rule mới nằm cuối `.gitignore`, bản đầy đủ ở `PROPOSED_IGNORE_RULES.txt` (**{len(rules)} dòng gồm comment; {summary['effectiveRuleLines']} rule**). Chỉ áp dụng vào các output roots cụ thể:

- Task 3 `screenshots/`, `evidence/`.
- UX `screenshots/`, `e2e-screenshots/`; validation UI `screenshots/`.
- Task 4/final acceptance `evidence/`.
- Task 5 và Task 6 `evidence/`.
- Hardening trước Task 1: thay ignore cả thư mục bằng ignore children kèm allowlist input/report.
- Cache local `/src/mobile/.vitest/`.

Không thêm ignore extension toàn cục cho JSON/Markdown/CSV/DOCX/PDF/PNG. Có ngoại lệ path cụ thể cho manifest, aggregate results, baseline/checklist/recognition data, corrected fixtures và proof PDF chọn giữ. Đã bỏ 8 rule cũ che các Contract Template test sources, script Phase1, 30 originals và toàn bộ hardening folder; các ignore không liên quan được giữ nguyên.

**713 dependency/report files** được `git check-ignore --no-index` xác minh không bị ignore; `RETAINED_DEPENDENCIES.csv` nêu lý do từng file. Bao gồm frozen Task1/2 datasets (catalog/checklist JSON, runtime DOCX/PDF mà tests đọc), baseline UI source Task3, 30 originals tracked, Main/Holding standards tracked, exact negative semantic DOCX, corrected DOCX cũ, 01/03/10 và 13 bản sửa Task6, các manifest/oracle/report inputs. Không di chuyển fixture, không sửa đường dẫn test.

Phân biệt **regression chạy mới** với **tái tạo mọi ảnh/báo cáo lịch sử**: source và đầu vào regression quan trọng có thể commit; raw output lớn và các TRX cũ được archive. Khi muốn tái tạo báo cáo lịch sử đầy đủ, khôi phục đúng raw evidence/TRX từ archive hoặc chạy lại recorder tương ứng vào output riêng. Không dùng việc ignore làm bằng chứng tests có thể tự tái sinh mọi lịch sử không cần input.

## Tracked files và nhóm chưa rõ

`TRACKED_CHANGES_REQUIRING_REVIEW.csv` liệt kê **40 tracked changes ban đầu**, giữ nguyên toàn bộ. `.gitignore` không thể làm chúng biến mất. Không thực hiện `git rm --cached`, không unstage.

Trong đó **10 file nhóm G** tại `UNCLASSIFIED_RETAINED.csv` gồm các `.docm` báo cáo/hợp đồng và `.docx.tmp` đã thay đổi từ trước; chưa có căn cứ coi chúng là rác hoặc discard. Tất cả vẫn hiện trong Git Changes, được backup đủ byte/hash và cần người phụ trách quyết định riêng. Các tracked source/test trong danh sách tiếp tục giữ để review/commit bình thường; không đề nghị untrack chúng.

## Kiểm chứng sau cleanup

- **{len(source_before):,} source/test/script/fixture files** đã hash trước/sau: không đổi. Đối chiếu **4.948 file backup với working tree**, chỉ `.gitignore` khác; không thiếu file nào.
- 30 originals đúng baseline SHA256; standards, negative control và repaired fixtures tồn tại; retained dependencies không bị ignore.
- `.NET Release build` PASS qua test build; unit **{tests['unit']['passed']}/0/0**, gồm semantic/recognition/processor/guidance và probes 65/27 trong recorder, không cộng probe vào xUnit count.
- Owner Web tests **{tests['ownerUi']['passed']}/0/0**, TypeScript/Vite build PASS. Build vẫn có warning chunk >500kB; không mở rộng phạm vi để sửa bundle.
- Integration **{tests['integration']['passed']}/0/0**: ba bản sửa 01/03/10 full lifecycle, template management/version/assignment, Tenant document permission và Staff Location scope; DB disposable, không ghi production.
- `git diff --check` chạy PASS sau chỉnh ignore; còn cảnh báo CRLF sẵn có. Git index entries/staged state không đổi.

Evidence kiểm chứng cleanup được ghi ngoài repository ở `{verification}`; hash manifest riêng `{archive.parent / 'cleanup-verification-manifest.json'}`. Không nhập log/TRX mới vào Git Changes. Các lượt unit/UI/integration là cohort khác nhau, không cộng thành một pass rate tổng.

## Dừng ở ranh giới an toàn

Không dùng reset/clean/restore hàng loạt; không xóa, move, untrack, unstage, force push, commit hoặc push. Source nghiệp vụ Tasks 1–6 và các thay đổi khác giữ nguyên. Chưa có thao tác xóa/untrack nào cần phê duyệt được thực hiện. Việc quyết định 10 file chưa rõ hoặc loại tracked artifact khỏi index là bước riêng, không tự suy ra từ cleanup này.
'''
(OUT / 'README.md').write_text(text, encoding='utf-8')
print(json.dumps(dict(before=len(before), ignored=len(hidden), after=len(after), archiveMiB=info['archiveBytes']/1048576,
                     sourceUnchanged=len(source_before), tests=tests, indexUnchanged=True), ensure_ascii=False))
