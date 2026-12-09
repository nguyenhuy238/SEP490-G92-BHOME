# Phase 2 — Repository Minimalization

Ngày 09/12/2026; nhánh member/Long. **Closure đã hoàn tất: integration 6/6 sau cleanup được duyệt; Git Changes 201. Chi tiết ở cuối tài liệu.**

Trạng thái Phase 2 trước closure. Phạm vi: vệ sinh Git Changes, không thay production, schema, nghiệp vụ, required fields hoặc validation. Chưa xóa file vật lý, untrack, unstage, commit, merge hoặc push.

## Tập file giữ lại

`SUMMARY.json` và `WORKTREE_AFTER.json` thống kê cuối, phân nhóm và dung lượng. 26 production files là thay đổi đã có trước Phase 2, không phải production được sửa trong cleanup. Giữ test source, script regression/audit, các fixtures có dependency thực tế, tài liệu nghiệm thu/phạm vi. 30 originals và standards đã track vẫn được giữ dù không xuất hiện trong Git Changes.

603 file untracked của tập 788 ban đầu được ignore sau khi đối chiếu đúng SHA256 với archive. Không xóa chúng khỏi đĩa. Ignore dùng các đường dẫn task lịch sử riêng biệt trong `.gitignore`, có ngoại lệ cho từng đầu vào cần giữ; không ignore toàn bộ extension, tests hay docs. Block mới có 133 dòng rule thay cho block 642 rule cũ và các ngoại lệ dư thừa. Tracked files không bị loại bởi ignore.

Tập giữ lại vượt mục tiêu 150 vì có 75 DOCX source/runtime làm đầu vào độc lập cho replay HTTP/PDF của Task 1/2, cùng nguồn test và các fixtures còn lại. Những runtime DOCX này là input đóng băng của phép thử PDF, không phải PDF output để lưu cho đẹp báo cáo. Task 1 chứa cả hành vi trước hardening; dùng engine hiện tại để tạo lại không bảo đảm giữ đúng input lịch sử, đặc biệt semantic negative cũ. Chưa thay logic/expectation để giảm tiếp số file. Ba cặp source DOCX trùng byte vẫn giữ tên case để không đổi ánh xạ replay; không tuyên bố đã loại bỏ chúng.

28 file catalog/checklist đã được gộp vào `tests/fixtures/contract-template-guidance/backend-cases.json`; toàn bộ giá trị được đối chiếu deep equality. 27 file bớt khỏi tập commit nhờ consolidation; không có dữ liệu oracle hay test case bị bỏ. Owner UI test và Task 3 browser helper chỉ đổi cách đọc/path. Hai baseline TSX trước đó nằm trong `.tools/validation-ui-before` nay được giữ dưới `tests/fixtures/contract-template-guidance/validation-before`, helper dùng đường dẫn mới.

## Hồ sơ nghiệm thu

- `IMPLEMENTATION_AND_ACCEPTANCE.md`: tổng hợp Tasks 1–6 và chi tiết semantic hardening/giới hạn/kết quả lịch sử.
- `OWNER_REPAIR_RESULTS.csv`: 16 case khác nhau; ba bản có DB lifecycle lịch sử, 13 bản chỉ template acceptance. UAT người thật NOT RUN.
- `SEMANTIC_VALIDATION_MATRIX.csv`: đúng 25 case của lượt cuối Task 5; các lượt fail/trung gian vẫn trong archive.
- `../contract-template-field-audit/`: kiến trúc/data flow, Field Data Source Matrix, catalog 41 IDs.
- `../contract-template-final-acceptance/ORIGINAL_30_TEMPLATES_RESULTS.csv`: kết quả riêng 30 originals, acceptance 0/30.
- `../contract-template-task5/`: Legacy Audit Runbook và Owner UAT Guide.
- `../contract-template-task6/`: supported scope, final scope acceptance, final release decision, quyết định Single-Owner.

Main 24/Holding 22 trường bắt buộc giữ nguyên. ENGINE IMPLEMENTATION COMPLETE: YES trong supported scope; CAPSTONE DEMO READY: YES cho Testing được chuẩn bị; PRODUCTION RELEASE READY: NO. RB-02 audit DB/private storage lịch sử BLOCKED; RB-03 UAT độc lập NOT RUN. Không suy ra production readiness từ cleanup.

## Archive và truy xuất lịch sử

Archive gốc ngoài repository:
`C:\FPT\Test\BHOME-evidence-archives\repository-cleanup-20261209T103545Z\bhome-evidence-and-working-changes.zip`

4.948 file, 201.382.947 bytes; SHA256:
`13f002fc6fee035b0188bc8caf6cc7b08ac4d2a486e04c11e2b6bf1577a489bd`.

Đã đọc lại toàn bộ payload và đối chiếu SHA256 trong `_backup_metadata/manifest.json`. 768/788 file có bản sao đúng nội dung trong archive gốc. 20 file chưa có hoặc khác hash được bổ sung vào `phase2-before-supplement.zip` cùng thư mục, 434.953 bytes; SHA256 trong SUMMARY.json. Archive bổ sung được đọc và kiểm từng entry trước khi ignore. Không nhân đôi archive 192 MiB.

Manifest của từng ZIP chứa path, size, SHA256; ZIP giữ cấu trúc repo. Khi cần báo cáo/ảnh/PDF/HTTP/TRX cũ: mở manifest, tìm đường dẫn gốc, giải nén vào một thư mục tham khảo riêng ngoài repository; dùng Get-FileHash -Algorithm SHA256 đối chiếu. Supplement có ưu tiên với đúng phiên bản file cập nhật. Không ghi đè source hiện tại để xem evidence.

`DEPENDENCY_REVIEW.json` audit lại đủ 713 references trước: A 101 đầu vào/tài liệu cần giữ; A chuyển sang canonical oracle 28; B 127 hồ sơ lịch sử; C 457 output có thể sinh lại hoặc cần đúng archived run khi dựng báo cáo lịch sử. Không kết luận một dependency đã lỗi thời nếu chưa có bằng chứng. Các script Report-/Build- evidence lịch sử và Prepare-/Verify-RepositoryCleanup.py thuộc workflow tái dựng hồ sơ cũ: cần restore matching archived run/metadata vào workspace tham khảo; không là prerequisite của unit/UI/lifecycle regression hiện tại. Các link evidence cũ trong báo cáo giữ nguyên ý nghĩa đường dẫn gốc và được tra bằng manifest, không cần commit hàng trăm ảnh để mở link tại chỗ.

## 10 file Word đã track

`TRACKED_WORD_REVIEW.json` ghi path, status, Git provenance, dependency và ZIP entry diff. Cả 9 `.docm` và một `.docx.tmp` chỉ thiếu `word/vbaProject.bin` so với HEAD; không entry nào khác thay đổi, kể cả document.xml. Không thực thi macro. Tìm literal reference trong scripts/tests/src không thấy sử dụng các path này. Mục đích tài liệu/biến thể đã rõ, nhưng chủ đích và người tạo thay đổi loại macro chưa được xác nhận. Giữ nhóm cần quyết định riêng, không ignore/restore/untrack; không suy ra tất cả DOCM là file tạm hoặc nội dung có thể bỏ. `.docx.tmp` là ứng viên dọn riêng sau khi người dùng duyệt.

## Kiểm chứng từ tập file dự kiến commit

Workspace kiểm chứng ngoài repo nằm tại `phase2-validation/repository` cạnh archive. Được copy current bytes của git ls-files cộng untracked chưa ignore; không copy các thư mục evidence bị loại. Metadata audit trước cleanup có trong bản xuất nhưng không được dùng làm input regression. Thư viện npm tái dùng bằng junction từng package bên thứ ba; workspace @bhome/client-core trỏ vào packages/client-core của bản xuất, không trỏ source repository chính. NuGet dùng cache chuẩn. Có thể tạo bản xuất mới bằng:

`python scripts/Export-ContractRegressionTree.py C:/path/outside-repository/new-export`

Script chỉ copy vào thư mục mới, kiểm SHA256 và ghi manifest bên cạnh, không xóa/unstage hay commit. Cài dependency theo package-lock/declared .NET projects, không lấy lại source hoặc evidence bị ignore. Browser harness cần Edge/Playwright; các bài PDF cần image bhome/contract-converter:local. Lifecycle runner cần Docker và postgres:16-alpine disposable. So sánh UX trước/sau bằng Test-ContractTemplateUx.mjs cần Git HEAD gốc `2ccd1449d72b84a16af2bc3169a857e40c50b000`; đây là dependency lịch sử được khai báo, không cần cho 105 unit UI tests.

Lệnh unit (đặt BHOME_FIELD_AUDIT_OUTPUT vào output ngoài source để không ghi đè frozen inputs):

```powershell
dotnet test tests/backend/BHome.Infrastructure.UnitTests/BHome.Infrastructure.UnitTests.csproj -c Release --filter 'FullyQualifiedName~TemplateSemanticCompatibilityTests|FullyQualifiedName~TemplateRecognitionHardeningTests|FullyQualifiedName~ContractTemplateTask2ReplayTests|FullyQualifiedName~ContractTemplateFieldAuditTests|FullyQualifiedName~DocxTemplateRecognitionTests|FullyQualifiedName~DynamicDocxEngineTests|FullyQualifiedName~OwnerTemplateGuidanceTests' --logger trx
```

105 UI tests: chạy toàn bộ src/features/contract-templates và bốn file contracts: ContractDraftInventory, ContractsNavigation, MainDraftReleasePanel, MainDraftTemplateErrors (`.test.tsx`), bằng Vitest tại root src/owner-web. Đã chạy 102 + 3 case khác nhau, không cộng lặp. Build: tsc -b rồi vite build, VITE_API_MODE=api và VITE_API_BASE_URL=https://api.example.com (chỉ build, không gọi môi trường thật).

Integration:

```powershell
powershell -NoProfile -File scripts/Test-Compact24Isolated.ps1 -Configuration Release -Filter 'FullyQualifiedName~Task5OwnerRepairedWorkflowTests.ExactOwnerCopyFullLifecycle|FullyQualifiedName~TemplateManagementHttpPreviewVersionsAssignmentsAndConflicts|FullyQualifiedName~Task6ContractPermissionTests' -ResultsDirectory C:/external/results
```

Đặt BHOME_FINANCIAL_ACCEPTANCE_OUTPUT và BHOME_CONTRACT_QA_DIR ngoài source. Kết quả cuối và giới hạn chạy ở SUMMARY.json. Log/TRX mới ở phase2-validation ngoài repository. Lượt integration đầu thiếu dung lượng ổ C trong bước copy native DLL; sau đó Docker tạm không khởi động. Đã thử nén NTFS các build output vừa tạo trong bản xuất, không xóa file, rồi thử khởi động Docker CLI. Những lỗi môi trường này không được ghi thành test PASS hoặc lỗi engine. Không chạy audit DB lịch sử hoặc UAT người thật trong cleanup.

## Kết quả Phase 2 cuối

Git Changes: **788 → 201**; {'gitConfiguration': 1, 'trackedWordNeedsDecision': 10, 'productionSource': 26, 'testCodeAndScripts': 48, 'essentialDocumentation': 25, 'essentialFixtures': 91}.

Unit **222/222**, UI **105/105** (102 + 3 khác nhau), Owner typecheck/Vite build và .NET unit-project Release build **PASS** trong bản xuất riêng. Hai MJS helpers kiểm syntax PASS; Python export script parse AST PASS. `git diff --check` PASS với cảnh báo CRLF đã có. Integration Phase 2 **BLOCKED trước khi chạy test** do C: hết dung lượng khi copy native DLL/PDB; Docker tạm lỗi, sau khởi động đã phản hồi version 29.9.2 nhưng build vẫn thiếu chỗ. **Không sử dụng kết quả 6/6 integration của cleanup trước để gọi Phase 2 PASS.** Không xóa build/evidence để giải phóng chỗ vì yêu cầu dừng trước xóa vật lý.

Giữ nguyên hash 2.273 file trong src/packages thuộc snapshot bảo vệ (loại node_modules, bin/obj/dist và test filenames), 30 DOCX originals, templates và Git index. Không mất trước/sau file nào; `INTEGRITY.json` ghi rõ bốn file sẵn có đổi nội dung có chủ đích, không có production file. Nhóm 10 Word changes vẫn chờ quyết định riêng; nội dung thay đổi đã xác định, ý định loại macro chưa được chủ thay đổi xác nhận.

## FINAL — Repository Cleanup Closure (09/12/2026)

Đã chấp nhận mức 201 Git Changes, không tinh giản/refactor thêm source, test hoặc fixture. **Git Changes cuối: 201; staged: 0; tracked deleted: 0.** 10 tracked Word files được người dùng xác nhận **giữ nguyên để quyết định sau**. Không restore/untrack; cả 10 hash hiện tại giữ nguyên và có bản sao chính xác đã đọc/kiểm SHA256 trong archive gốc. TRACKED_WORD_REVIEW.json ghi quyết định mới; không suy ra việc loại macro được duyệt để commit.

### Dung lượng và thao tác được duyệt

Lúc bắt đầu closure C: còn khoảng 223 MiB. Đã đo/phân loại các bin/obj/dist, node_modules, cache NuGet/npm; danh sách **đường dẫn đầy đủ, dung lượng, cách tái tạo và hành động** nằm ở `SUMMARY.json` → `closure.diskCandidates` và audit ngoài repo `closure/disk-candidates-final.json`. Các dung lượng này là logical bytes của thời điểm audit, không mặc định bằng dung lượng sẽ giải phóng trên mọi filesystem.

Người dùng chỉ duyệt xóa hai thư mục build sau, đều đã xác minh absolute path trong workspace, không reparse point, không tracked file hoặc tiến trình test tương ứng đang chạy:

- `C:\FPT\Test\SEP490-G92-BHOME\tests\backend\BHome.Application.UnitTests\bin`: 1.967.999.902 bytes, 450 file.
- `C:\FPT\Test\SEP490-G92-BHOME\tests\backend\BHome.Domain.UnitTests\bin`: 1.964.623.104 bytes, 446 file.

Đã xóa **đúng hai bin**, tổng 896 generated build files. Có thể sinh lại bằng `dotnet test` project tương ứng; giữ nguyên csproj, source và NuGet cache. Quan sát ngay trước/sau thao tác: **3.935.100.928 bytes ≈ 3,66 GiB** được giải phóng. Dung lượng C: cuối khoảng 5.06 GiB; con số có thể thay đổi do các tiến trình khác.

Các thư mục còn lại chỉ báo cáo, **không xóa**: bin/obj/dist khác, node_modules (~838 MiB), NuGet cache (~3,52 GiB), npm cache (~200 MiB). Giữ cache phục vụ restore/build. Không xóa dữ liệu DB/private MinIO hoặc Docker volume đang dùng của hệ thống, archive evidence, source, test code hay fixture. Runner integration dùng tài nguyên test disposable riêng theo cơ chế hiện có; không lấy connection của DB làm việc.

### Regression và build cuối

- Integration **6 passed / 0 failed / 0 skipped**, chạy lại **sau khi xóa hai bin được duyệt**, từ `phase2-validation/repository` độc lập. Filter giữ đúng 3 exact-copy Owner lifecycle cases, template/version/assignment management và 2 Task 6 permission cases. **Release build các project integration/dependencies PASS.** TRX/log mới: `closure/integration-after-approved-cleanup/` và `closure/integration-after-approved-cleanup.log` cạnh archive.
- Trước khi xóa, một lượt 6/6 cũng đã đạt bằng property MSBuild `CreateHardLinksForCopyLocalIfPossible=true` để tái dùng thư viện NuGet; đã đọc property trong SDK targets. Lượt cuối dùng lại lệnh runner chuẩn, không thêm property này. **Không cộng hai lượt thành 12 test độc lập.** Các hard links dependency đã tạo vẫn có thể được build cache dùng lại; không có source/evidence bị link sang repository chính để thay input bị thiếu.
- Owner Web typecheck/Vite build, **222 unit và 105 UI** là kết quả Phase 2 đã thực thi trên protected source/fixtures giữ nguyên; closure không chạy lại hoặc báo chúng thành lượt mới. Owner build có cảnh báo chunk size, không lỗi build.
- `git diff --check`: **PASS**, còn cảnh báo CRLF trước đó. Không đổi nghiệp vụ, schema, required fields, validation, provider, signing/payment/activation rules.

### Toàn vẹn và danh sách dự kiến commit

Đối chiếu SHA256 **2.776 protected source/test/fixture/script files**, snapshot production **2.273 file**, **30 originals**, Main/Holding standards và negative fixture: giữ nguyên. 10 Word files giữ đúng bytes trước closure; **Git index entries giữ nguyên**, không stage/unstage. Thư mục export khớp protected inputs; đã bổ sung export helper còn thiếu vào bản xuất, không mang lại evidence bị ignore.

`WORKTREE_AFTER.json` là danh sách đủ 201 path/status/nhóm. Trường **proposedGroup** chia thành các commit đề xuất (chưa stage hoặc commit):

1. Backend recognition/semantic validation + unit regression: **16 file**.
2. Owner Web template UX/guidance + component oracles/baseline helpers: **24 file**.
3. HTTP/lifecycle/permissions regression, fixture inputs, audit/browser scripts: **108 file**.
4. Các contract-draft/DTO/client-core changes đã có trước cleanup: **14 file**, cần review riêng theo tính năng; không gán là code mới của cleanup.
5. Supported scope và hồ sơ nghiệm thu: **13 file**.
6. Ignore rules, export/audit tooling và báo cáo cleanup: **16 file**.

**191 file thuộc đề xuất commit; 10 Word files có nhóm HOLD, chưa đưa vào đề xuất commit.** Đây là cách gom để review, không tự tạo commit hoặc tuyên bố các nhóm hoàn toàn độc lập; cần kiểm dependency giữa DTO/API/UI và review thay đổi có từ trước khi thực sự chia commit. Hồ sơ cleanup được cập nhật ngay trong các file hiện có, không tăng số file Git Changes. Không commit, merge hoặc push.

## Develop integration — 09/12/2026 (sau closure)

Theo yêu cầu Owner: fetch và fast-forward `member/Long` từ `2ccd1449` lên `origin/develop` **6e4fd58d**; giữ thay đổi local chưa commit. Tập 201 file trước merge được lưu ZIP ngoài repository có manifest/SHA256, kiểm đọc từng entry; stash trước merge cũng được giữ, không pop/drop. Backup: `C:\FPT\Test\BHOME-merge-backups\develop-20261209T115626Z\before-develop-merge.zip`, SHA256 `2aea1059f19453e080cd9fee8bcf1c9a2d675aa70915d2962824923d2f8031c7`.

Có 6 conflict khi apply lại local work: browser template script, StaticContractFacts, TemplateRecognitionReport, ContractTemplatesPage, TemplateChecklistView, DynamicMainWorkflowTests. Đã ghép và giải quyết hết; index không còn unmerged entries hoặc staged changes. Không tạo commit mới hoặc push. Nhánh hiện chứa lịch sử develop mới bằng fast-forward; local work tiếp tục ở working tree.

Giữ nguyên shell cấu hình tổng hợp bốn tab, router/sidebar, Holding/Main settings từ develop. Giữ detail mẫu, preview modal, history/menu, checklist/hướng dẫn sửa, semantic hardening và runtime messages từ local. Giữ thư viện biến, warning acknowledgement, structured rows và appendix mới. Owner đã xác nhận giữ policy **Main 24/Holding 22**, không nhận việc chuyển các identity fields thành optional từ develop; đã ghi quyết định trong docs/api/CONTRACT_CONFIGURATION_IMPLEMENTATION.md và thêm regression asserts. Điều chỉnh tests của incoming policy optional sang đúng optional fields còn lại, không bỏ test. Catalog đã đổi namespace ở develop nên các test local bổ sung using tương ứng.

Test sau merge: **419 unit backend**, **169 UI** (92 template + 77 settings/router, không trùng file), **9 integration** đều PASS, không fail/skip trong lượt cuối. Owner typecheck/Vite build và .NET Release builds PASS; `git diff --check` PASS, chỉ cảnh báo line endings trước đó. Integration gồm exact Owner copies 01/03/10, template version/assignment, Tenant/Staff scopes, pinned wrong semantic và hai ca appendix/location-settings từ develop.

Lượt đầu có compile errors vì namespace catalog đổi; đã bổ sung using. Lượt tests trước xác nhận policy có failures do develop optional policy và test hardening cũ; đã giữ policy Owner duyệt. Lỗi pinned fixture do structured fee seed mới làm configuration đổi sau khi save legacy draft; đã tách dữ liệu này khỏi fixture semantic lịch sử, vẫn yêu cầu đúng HTTP409/semantic mismatch và giữ hash/binding. Một assertion UI chờ quá sớm trước tải dữ liệu xong đã đổi sang waitFor; logic production loading giữ nguyên. Các log/TRX trung gian và cuối ở thư mục backup ngoài repo, RESULT.json ghi kết quả.

Tất cả 201 path trước merge vẫn tồn tại; 175 giữ nguyên nội dung (cho phép đổi CRLF/LF), 26 được ghép với develop hoặc bổ sung tests. Cả 10 Word files vẫn giữ đúng SHA trước merge; chúng hết hiện Modified vì develop đã commit đúng nội dung bỏ VBA đó (`0221279c`), không phải bị restore/discard. Số Git Changes sau merge: **192**; khác số 201 là do một số local changes đã có trong develop và thêm các file hòa giải/policy tests. Báo cáo closure/count cũ ở trên là snapshot trước merge, không sử dụng làm inventory hiện tại. Chi tiết preservation/RESULT trong thư mục backup. Không sửa hoặc xóa originals/fixtures/evidence để giải conflict.

## PR #233 — CI follow-up (09/12/2026)

CI run 48302603526 on 63145356 exposed gaps beyond the selected local tests reported above: Web.Dockerfile did not copy the JSON imported by an Owner test during typecheck; new browser scripts lacked Node/browser lint globals and had unused bindings; new C# source/tests and retained JSON/Markdown had not passed repository format gates. This was an incomplete pre-push gate check, not evidence that selected PASS counts represented all CI jobs.

Fixes retain all gates, tests, template details and the approved Main24/Holding22 policy. Docker now copies only the canonical guidance JSON needed by Owner typecheck. ESLint recognizes the existing Node/Chromium script environment; unused imports/bindings are removed. Prettier and dotnet format change layout only; JSON deep equality and 30 original SHA256 checks are preserved.

The original four integration-shard artifacts were inspected. Legacy Task4 fixtures are updated for the approved Single-Owner model (Staff, Tenant and anonymous cannot read/assign a confirmed template; no unauthorized assignment row), calendar setup and explicit converter configuration. Task5 diagnostic paths get per-contract temp defaults when local output env variables are absent. Browser harnesses use installed Chromium on Linux, explicit preview navigation and current warning labels. The static amount API case explicitly accepts non-blocking warnings while still asserting mismatching runtime data is rejected. No production validation, permission or signing/payment gate is relaxed.

Evidence for this follow-up is outside the repository at `C:/FPT/Test/BHOME-ci233/`. Earlier failed log/TRX files remain available. Local deployment tests on Windows cannot import fcntl; the Python Linux container run lacks Docker CLI for the Compose-required case. These environment limitations are not recorded as PASS; the Linux GitHub frontend-quality job remains authoritative for deployment gates. Final pushed SHA and remote job outcomes are reported in chat after CI completes.
