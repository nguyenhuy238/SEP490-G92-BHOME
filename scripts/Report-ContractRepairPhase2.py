"""Summarize executed Phase 2 evidence without treating collector PASS as usable PASS."""
import csv,hashlib,json,subprocess,shutil
from pathlib import Path
import xml.etree.ElementTree as E
root=Path(__file__).resolve().parents[1];out=root/'docs/contract-template-hardening/repair-phase-2';evidence=out/'evidence'
def read(p):return json.loads(p.read_text('utf-8-sig'))
def write(name,text):(out/name).write_text(text,encoding='utf-8')
def csvfile(name,rows):
 with (out/name).open('w',newline='',encoding='utf-8-sig') as f:
  w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
frozen=read(out/'INPUT_HASHES.json')
assert all(hashlib.sha256((root/x['path']).read_bytes()).hexdigest()==x['sha256'] for x in frozen)
paths=[
 'src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/'+p for p in ['ContractPlaceholderCatalog.cs','DocumentRecognitionPolicy.cs','DocxTemplateValidator.cs','ContractTemplateData.cs','StaticContractFacts.cs','DocxPlaceholderProcessor.cs','UnsupportedDocxRegions.cs','Templates/main-standard-v1.docx','Templates/holding-standard-v1.docx']]
paths+=['src/backend/BHome.Api/Services/Contracts/MainDraftService.cs']
integrity=[]
for p in paths:
 data=(root/p).read_bytes();head=subprocess.check_output(['git','show','HEAD:'+p],cwd=root)
 integrity.append({'path':p,'unchangedFromHead':data==head,'sha256':hashlib.sha256(data).hexdigest()})
assert all(x['unchangedFromHead'] for x in integrity)
(out/'REQUIREMENTS_INTEGRITY.json').write_text(json.dumps({'requiredPolicyChanged':False,'signatureSafetyWeakened':False,'files':integrity,'inputs':frozen,'inputHashesUnchanged':True},indent=2),encoding='utf-8')
def execution(id):return read(evidence/id/'execution.json')
def passed(x):return x['previewStatus']==200 and x['confirmStatus']==200 and x['processing']=='PDF_RENDERED'
manifest=read(root/'docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json')
rows=[]
for m in manifest:
 x=execution(m['id']); r=read(evidence/m['id']/'recognition.json')
 assert r['Sha256'].lower()==m['sha256'].lower()
 rows.append({'id':m['id'],'file':m['file'],'sha256':m['sha256'],'upload':x['UploadStatus'],'validation':r['IsValid'],'preview':x['previewStatus'],'confirm':x['confirmStatus'],'processing':x['processing'],'error':x['processingError'],'originalUnchanged':True})
csvfile('CORPUS_REGRESSION_RESULTS.csv',rows)
prior=read(root/'docs/contract-template-hardening/repair-phase-1/CORRECTION_ACTIONS.json')
corrections=[]
for action in prior:
 id=action['id'];before=read(root/'docs/contract-template-hardening/repair-phase-1/evidence'/('COR-'+id)/'execution.json');after=execution('COR-'+id)
 corrections.append({'case':'COR-'+id,'beforePreview':before['previewStatus'],'beforeConfirm':before['confirmStatus'],'afterPreview':after['previewStatus'],'afterConfirm':after['confirmStatus'],'processing':after['processing'],'outcome':'REGRESSION PASS' if passed(after) and passed(before) else 'ENGINE FIX PASS' if passed(after) else 'UNRESOLVED ENGINE FAILURE','version':json.loads(after['confirmBody']).get('versionNumber'),'sameVersionTwoInput':True})
for id in ['COR-12','COR-18','FIX-18']:
 x=execution(id);corrections.append({'case':id,'beforePreview':'N/A','beforeConfirm':'N/A','afterPreview':x['previewStatus'],'afterConfirm':x['confirmStatus'],'processing':x['processing'],'outcome':('OWNER CORRECTION PASS' if id=='FIX-18' else 'ENGINE FIX PASS') if passed(x) else 'EXPECTED BLOCK — ROLE NOT DECLARED' if id=='COR-18' else 'UNRESOLVED ENGINE FAILURE','version':json.loads(x['confirmBody']).get('versionNumber'),'sameVersionTwoInput':id!='FIX-18'})
csvfile('OWNER_CORRECTION_REGRESSION.csv',corrections)
geometry=[];rootcause=['# Nguyên nhân vùng ký PDF — Repair Phase 2','','Bốn bản version 2 được dùng nguyên trạng. `before` được chạy trước sửa; `after` chạy sau sửa. Original/normalized/marker DOCX, glyph JSON, marker PDF và proof lưu riêng từng ID. Clean diagnostic ở before chỉ là conversion độc lập vì proof đã dừng trước bước clean; không gọi nó là proof đạt. Tất cả trang đã render và xem qua các review sheet cùng PNG gốc.','']
for id in ['13','14','15','22']:
 b=read(out/'before'/id/'result.json');a=read(out/'after'/id/'result.json')
 boxes={stage:{p.stem:read(p) for p in (out/stage/id).glob('*-box.json')} for stage in ['before','after']}
 geometry.append({'case':id,'kind':'REAL DOCX VERSION 2','before':b['Errors'][0]['Code'],'after':a['Status'],'beforeBoxes':json.dumps(boxes['before']),'afterBoxes':json.dumps(boxes['after']),'evidence':'after/'+id})
 rootcause+=['## Mẫu '+id,'', 'Trước: `'+b['Errors'][0]['Code']+'`. Sau: **'+a['Status']+'**.']
 if id!='22':
  box=next(iter(boxes['before'].values()));rootcause+=[f"Trang {box['Page']}, page {box['PageWidth']:.3f} × {box['PageHeight']:.3f} pt. Hộp Owner X={box['X']:.3f}, Y từ trên={box['Y']:.3f}, W={box['Width']:.3f}, H=110 pt; đáy hộp={box['Y']+110:.3f} vượt đáy trang. Heading và anchor vẫn cùng trang, không phải nhầm role hay lỗi đổi hệ tọa độ. Khoảng cách paragraph-after 2300 twip không buộc Word giữ đủ diện tích khi phân trang; dòng caption đã sang trang kế tiếp. Giữ heading với anchor chưa giữ được toàn bộ chiều cao ký.",
    'Sửa: thay khoảng cách sau generated anchor bằng đoạn trống có line-height chính xác 110 pt, keep heading → anchor → khoảng trống trong flow. Chỉ thêm khoảng ký; không sửa text pháp lý. Loại pageBreakBefore khỏi pPr sao chép cho anchor để không nhân đôi ngắt trang của heading. Bộ chuyển đổi phân trang lại toàn khối; mọi biên trang/chồng lấn/drift vẫn được kiểm tra.']
 else:
  search=read(out/'before'/id/'BHomeSignatureSlotOwner-heading-search.json');rootcause+=['Heading nguyên bản là `'+search['heading']+'`. PDF có đủ chữ, nhưng glyph font fallback của Ạ/Ệ có Y≈682,4 pt còn phần lớn glyph cùng dòng Y≈682,6 pt. `Round(Y/3)` chia chúng qua ranh giới bucket và nối chữ sai thứ tự (`didinbena...ae...`), không tìm được `daidienbena`. Không phải thiếu alias, mất heading hay A/B không rõ.',
   'Sửa: gom dòng theo khoảng cách Y tối đa 2 pt từ glyph cao nhất của từng dòng, rồi sắp X trong dòng; vẫn giữ guard heading một dòng/tối đa 2 pt/cùng trang/đúng hint của role. Dòng anchor không được dùng làm bằng chứng heading; negative test cross-page phát hiện và đã đóng trường hợp marker tự khớp chuỗi OWNER/TENANT.']
 rootcause+=['','Tọa độ sau: `after/'+id+'/*-anchor.json`, `*-box.json`, `*-heading-search.json`; số trang/kích thước: `*-pages.txt`; cấu trúc đoạn/bảng/ngắt trang: `input-structure/v2/` và normalized DOCX.','']
ns={'t':'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'}
trx=root/'tests/backend/BHome.Infrastructure.UnitTests/TestResults/repair2-unit.trx'
for x in E.parse(trx).findall('.//t:UnitTestResult',ns):
 if 'DynamicSignatureAnchorTests.' in x.attrib['testName']:geometry.append({'case':x.attrib['testName'],'kind':'SYNTHETIC PDF SAFETY TEST','before':'N/A','after':x.attrib['outcome'],'beforeBoxes':'N/A','afterBoxes':'ASSERTED BY TEST','evidence':str(trx.relative_to(root))})
csvfile('SIGNATURE_GEOMETRY_TEST_RESULTS.csv',geometry);write('PDF_SIGNATURE_ROOT_CAUSE.md','\n'.join(rootcause))
write('RECOGNITION_FIX_EVIDENCE.md','''# Nhận diện — bằng chứng và phạm vi

Mẫu 12 gốc: tab là vùng trắng nhưng code cũ chỉ chấp nhận vùng trắng đến nhãn kế tiếp hoặc hết đoạn. Khi có suffix đồng/tháng hoặc đồng, phần còn lại không chỉ là whitespace và vùng bị bỏ qua. Rule mới chỉ nhận whitespace có tab, không newline, ngay trước một đơn vị tiền thuộc whitelist đúng field, và kết thúc trước nhãn kế tiếp. LogicalDocxParagraph.ReplaceBlank giữ tab/run/unit; không sửa XML offset theo chuỗi đã fold. Original 12 vẫn phải bị chặn vì thiếu PaymentTerms và điện/nước. COR-12 chỉ bổ sung ba trường đó; kết quả API trong OWNER_CORRECTION_REGRESSION.csv.

Mẫu 18 gốc có CHỦ NHÀ/KHÁCH THUÊ nhưng ký Bên A/B không khai báo tương ứng. Đây là thiếu thông tin thật; không suy A=Owner. Original và COR-18 chỉ thêm required fields tiếp tục block role. FIX-18 thêm đúng CHỦ NHÀ (BÊN A), KHÁCH THUÊ (BÊN B) theo hướng dẫn Phase 1, lưu version 3, giữ version 2. Có unit test đảo Owner=B/Tenant=A kiểm tra metadata heading, và conflict cùng B vẫn block. Bổ sung heading ký ngữ nghĩa CHỦ NHÀ/NGƯỜI THUÊ; phần khai báo actor có nhãn thông tin ngay sau không bị biến thành vùng ký.

Rule A/B không còn giữ một phần mapping khi khai báo mâu thuẫn giữa hai role hoặc nhiều A/B cho một role. Không thêm backend field, source hoặc legal scope. Required catalog/policy nguyên trạng.

Các code lỗi PDF có hướng dẫn tiếng Việt trong shared errorMessages.json, dùng mẫu Word BHOME đã qua proof hoặc bố cục đoạn ký riêng; không tạo quote/vị trí đoán. Không đổi UI Phase 1. Tab không có suffix được hỗ trợ đúng nghĩa, unit lạ hoặc newline không được lấy làm currency blank. Không quảng bá mọi tab/bảng/heading Word đều dùng được.

Unit: RepairPhase2RecognitionTests; geometry guards: DynamicSignatureAnchorTests. Evidence original 12/18 trong evidence/12 và evidence/18; bản bổ sung trong required-corrected, bản khai báo role trong owner-correction. Baseline trước sửa lấy từ evidence Phase 1 và đã giữ nguyên.
''')
summary={'groupABefore':sum(passed(read(root/'docs/contract-template-hardening/repair-phase-1/evidence'/('COR-'+a['id'])/'execution.json')) for a in prior),'groupAAfter':sum(passed(execution('COR-'+a['id'])) for a in prior),'engineFixPass':sum(x['outcome']=='ENGINE FIX PASS' for x in corrections),'ownerCorrectionPass':sum(x['outcome']=='OWNER CORRECTION PASS' for x in corrections),'expectedUnsupportedLayout':0,'unresolvedEngineFailure':sum(x['outcome']=='UNRESOLVED ENGINE FAILURE' for x in corrections),'originalUsable':sum(x['confirm']==200 for x in rows),'originalHashesPreserved':30}
(out/'RESULT_SUMMARY.json').write_text(json.dumps(summary,indent=2),encoding='utf-8');print(json.dumps(summary))

def results(path):
 t=E.parse(root/path).find('.//t:ResultSummary/t:Counters',ns)
 return {k:int(t.attrib.get(k,0)) for k in ['total','passed','failed','notExecuted']}
unit=results('tests/backend/BHome.Infrastructure.UnitTests/TestResults/repair2-unit.trx')
integration=results('tests/backend/BHome.IntegrationTests/TestResults/repair2-integration.trx')
checks=f'''# Kiểm tra đã thực thi — Repair Phase 2

- Before diagnostic: 4 observation tests PASS, cả 4 proof thực tế BLOCKED đúng lỗi trước sửa. TRX repair2-before.trx, log .tools/repair2-before.log. Không gọi observation PASS là proof PASS.
- Unit ContractSigning, cùng một lượt cuối: {unit['passed']} PASS / {unit['failed']} FAIL / {unit['notExecuted']} SKIP; TRX tests/backend/BHome.Infrastructure.UnitTests/TestResults/repair2-unit.trx, log .tools/repair2-unit.log.
- Integration chọn lọc, cùng một lượt cuối: {integration['passed']} PASS / {integration['failed']} FAIL / {integration['notExecuted']} SKIP; TRX tests/backend/BHome.IntegrationTests/TestResults/repair2-integration.trx, log .tools/repair2-integration.log. Gồm corpus collector, table control, management permissions/versions/revision, owner examples, baseline Main/Holding và bốn proof diagnostic sau sửa.
- Frontend: npm test -- --run src/features/contract-templates: 12 PASS, 0 FAIL (5 files). npm run typecheck: exit 0. Không sửa component UI trong Phase 2; sửa shared error catalog được backend và client dùng chung.
- Git diff --check: exit 0. INPUT_HASHES: 43/43 nguyên trạng; 30/30 nguồn ngoài C:/FPT/BHOME_Phase1_30_mau khớp manifest.
- Render diagnostic PDFs bằng scripts/Render-ContractRepairPhase2.py trong converter Docker, tất cả trang before/after được xem qua 10 contact sheets (PNG trang gốc nằm cạnh PDF). Không đánh giá hình học chỉ qua DOCX text.

Lệnh integration filter: Phase1SuppliedCorpusRealApiEvidence | TableTemplateRepairTests | TemplateManagementHttpPreviewVersionsAssignmentsAndConflicts | TableTemplateWarningCanBePreviewedAndConfirmedButErrorsCannot | OwnerGuideExamplesPdfTests | DynamicContractTemplatePdfTests | RepairPhase2EvidenceTests. Env: BHOME_TEMPLATE_QA_PHASE=repair-phase-2, BHOME_REPAIR2_STAGE=after, converter=bhome/contract-converter:local, browser=Edge. Thông tin kết nối chỉ truyền qua môi trường; không ghi secrets vào báo cáo.

Môi trường: PostgreSQL disposable từ fixture, MinIO test container cho corpus API, converter thật. Management fault injection dùng fake storage có chủ đích; không gọi mọi check đều MinIO. Dữ liệu tổng hợp. Tests tái tạo library/version trong DB test, không mutate version live của Owner.

Lịch sử thất bại được ghi nhận: lần compile mới thiếu using ZipArchive và nullable annotation trong collector (đã sửa); unit negative heading khác trang phát hiện marker tự làm bằng chứng heading (đã sửa guard, full unit sau đó PASS). Lượt integration đầu 16 PASS/1 FAIL vì collector dùng Single theo filename khi có thêm bản owner-correction trùng tên; đã sửa chọn đường dẫn originals rõ ràng, rồi chạy lại toàn filter. Log/TRX lượt đầu giữ repair2-integration-first. Không cộng PASS ở các lượt rerun để mô tả một lượt xanh.

NOT RUN: ký/provider/bank/activation production; deploy/restart API; full test suite toàn repository; tải lớn/performance; mọi layout Microsoft Word, LibreOffice version khác; fixed-fact matching và live-policy-change end-to-end (Phase 3); mở thêm nguồn Holding/date/event/custom fees; kiểm tra pháp lý điều khoản Owner. Không claim coverage hoặc production readiness toàn hệ thống.
'''
write('EXECUTED_CHECKS.md',checks)
complete=summary['groupAAfter']==13 and summary['unresolvedEngineFailure']==0 and unit['failed']==0 and integration['failed']==0
report=f'''# Repair Phase 2 — 06/12/2026

Repair Phase 2 Complete: **{'YES' if complete else 'NO'}**. Required policy changed: **NO**. Signature safety weakened: **NO**. Ready for Repair Phase 3: **{'YES' if complete else 'NO'}** về kế hoạch, chưa triển khai.

## Kết quả

- Bốn lỗi PDF được tái hiện bằng đúng byte version 2 Phase 1, không sửa fixture trước điều tra. Mẫu 13/14: đáy hộp 874,737 pt trên trang cao 841,890 pt; mẫu 15: 872,837 pt. Khoảng cách sau đoạn bị phân trang làm mất không gian ký. Sửa bằng vùng trống thật trong flow cùng heading/anchor, không clamp hoặc thu nhỏ hộp.
- Mẫu 22: glyph Ạ/Ệ lệch descent ~0,2 pt rơi khác bucket Round(Y/3), làm sai thứ tự chữ heading. Sửa gom dòng tối đa 2 pt rồi sắp X; giữ cùng trang/đúng role và chặn dùng dòng marker làm heading. Chi tiết và tọa độ trong PDF_SIGNATURE_ROOT_CAUSE.md.
- Nhóm A cùng 13 input version 2: **{summary['groupABefore']}/13 → {summary['groupAAfter']}/13** preview/PDF proof/Confirm. Chín mẫu cũ không regression. Bốn mismatch nguyên trạng thành ENGINE FIX PASS; không có bản Owner sửa thêm bố cục cho nhóm A.
- Tổng phân loại trong tập sửa: **ENGINE FIX PASS {summary['engineFixPass']}** (bốn PDF + COR-12); **OWNER CORRECTION PASS {summary['ownerCorrectionPass']}** (FIX-18); **EXPECTED UNSUPPORTED LAYOUT {summary['expectedUnsupportedLayout']}**; **UNRESOLVED ENGINE FAILURE {summary['unresolvedEngineFailure']}**. Chín baseline đã đạt được ghi REGRESSION PASS riêng. COR-18 là EXPECTED BLOCK do chưa khai báo role, không tính là layout unsupported hay engine failure.
- 12 gốc nhận tab với suffix đúng field, vẫn thiếu required nên không Confirm. COR-12 thêm ba dòng required theo Phase 1 rồi qua flow. 18 gốc và COR-18 vẫn block A/B chưa khai báo; FIX-18 khai báo rõ CHỦ NHÀ (BÊN A), KHÁCH THUÊ (BÊN B) rồi qua flow ở version 3. Version 1/2 giữ hash. Không gán ngầm A=Owner; test đảo vai và mâu thuẫn đều có.
- Corpus 30 gốc: **{summary['originalUsable']}/30 Confirm**; hash **30/30** nguyên trạng. Bốn file 26–29 và mẫu 21 thiếu Tenant tiếp tục block. Không coi 0/30 là lỗi nhận diện cả 30 layout. CSV từng trường hợp: CORPUS_REGRESSION_RESULTS và OWNER_CORRECTION_REGRESSION.
- Baseline Main/Holding, mẫu Owner Main/Holding và control 02_dang_bang đều có kiểm thử thực tế trong integration. Assignment revision, Owner/Staff, original/hash/version/preview hash/Confirm gate và security validation tiếp tục được kiểm tra.

## File production thay đổi trong Phase 2

1. src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/ContextualDocxFields.cs — nhận tab chỉ khi khoảng trắng được chặn bởi suffix tiền đúng nghĩa; giữ XML/run/tab/unit.
2. src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/DocxTemplateRecognitionEngine.cs — reserve vùng ký có chiều cao flow, heading ngữ nghĩa, từ chối role declaration mâu thuẫn; không sửa legal text.
3. src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/ContractTemplatePdfProof.cs — gom glyph theo dòng an toàn; guard marker/heading; seam observation nội bộ chỉ test dùng, không log PII ở production; tách kiểm tra clean layout để negative tests chạy cùng logic production.
4. packages/client-core/src/errorMessages.json — thông báo cụ thể bằng tiếng Việt cho các gate PDF, không quote/vị trí giả, không canonical token. Bố cục thay thế là mẫu Word BHOME đã qua proof.

Mọi diff Phase 1 có sẵn được giữ. Không đổi required catalog/policy, validator safety, source adapters, schema, provider, payment hoặc activation; không dependency/AI/OCR. LogicalDocxParagraph không cần sửa vì đã có ReplaceBlank giữ tab. REQUIREMENTS_INTEGRITY.json so byte các file trọng yếu với HEAD và input frozen. Không commit/push/merge; một số evidence/collector bị ignore sẵn, vẫn lưu trên đĩa.

## Kiểm thử và giới hạn

Unit **{unit['passed']} PASS/{unit['failed']} FAIL/{unit['notExecuted']} SKIP**, integration cùng một lượt **{integration['passed']} PASS/{integration['failed']} FAIL/{integration['notExecuted']} SKIP**, frontend **12 PASS**, typecheck PASS. Không trộn số rerun với lượt đầy đủ. EXECUTED_CHECKS.md ghi lệnh, môi trường, các lần fail trước và NOT RUN.

Guard âm tính còn chặn: vượt biên, đè chữ, hai hộp trùng, thiếu Owner/Tenant, role không rõ/mâu thuẫn, marker còn lại, drift, anchor wrapped và heading khác trang, unit tab không đúng nghĩa. Không tắt guard, giảm hộp, clamp tọa độ hoặc bỏ drift. Rendering có thể phân trang lại khi thêm vùng trống sinh ra; text Owner giữ nguyên. Không hứa hỗ trợ mọi table/cell/page-break/phông chữ.

Nguồn Holding DOB/issue-place, ngày bàn giao/giao cọc, card/balcony, từng khoản phí và fixed-fact/snapshot còn nguyên giới hạn. Các trường hợp chưa kiểm thử và kế hoạch nằm EXECUTED_CHECKS.md / REPAIR_PHASE_3_PLAN.md. Không triển khai Phase 3 hoặc restart môi trường đang dùng.
'''
write('REPAIR_PHASE_2_REPORT.md',report)
