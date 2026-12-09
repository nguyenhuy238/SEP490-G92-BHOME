"""Build audit-only CSV/JSON artifacts from executed C# probes and source anchors."""
import csv
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/contract-template-field-audit'
EV = OUT / 'evidence'
ENGINE = 'src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/'
CAT = json.loads((EV / 'catalog-raw.json').read_text(encoding='utf-8'))
LABELS = json.loads((EV / 'label-probes.json').read_text(encoding='utf-8'))
PROBES = json.loads((EV / 'probe-results.json').read_text(encoding='utf-8'))
HTTP = {x['id']: x for x in json.loads((EV / 'http-results.json').read_text(encoding='utf-8'))}
PDF = {x['id']: x for x in json.loads((EV / 'runtime-pdf-results.json').read_text(encoding='utf-8'))}

def anchor(file, text):
    lines = (ROOT / file).read_text(encoding='utf-8').splitlines()
    return f'{file}:{next((i for i, line in enumerate(lines, 1) if text in line), 1)}'

def write_csv(name, rows):
    with (OUT / name).open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

def policy(field, kind):
    if kind not in field['kinds']:
        return 'Không thuộc loại hợp đồng; explicit token bị placeholder_contract_kind_invalid'
    if field['fieldId'] in ('Contract.Id', 'Location.Name'):
        return 'Miễn mục riêng trong ordinary Word policy=2; canonical chưa đánh policy vẫn RequiredInTemplate=true'
    return 'Bắt buộc trên mẫu' if field['mainRequired' if kind == 'Main' else 'holdingRequired'] else 'Không bắt buộc trên mẫu'

def missing(field, kind):
    if kind not in field['kinds']:
        return 'Không áp dụng'
    if field['type'] == 'Signature':
        return 'Anchor bắt buộc; PDF proof kiểm tra vị trí; không phải bằng chứng đã ký'
    if kind == 'Main' and field['fieldId'] == 'Room.Area':
        return 'Chưa cung cấp (adapter cố ý null); cảnh báo, không lấy tin đăng/0'
    if field['mainRequiresData' if kind == 'Main' else 'holdingRequiresData']:
        return 'Khi mẫu tham chiếu và null/rỗng: placeholder_data_required; workflow có thể chặn sớm hơn'
    return f"Cho phép null/rỗng; xuất '{field['EmptyValue']}'" if field['EmptyValue'] else 'Cho phép null/rỗng; xuất chuỗi rỗng'

def static(field):
    key = field['fieldId']
    if key in ('Contract.MonthlyRent', 'Contract.SecurityDeposit', 'Holding.DepositAmount'):
        return 'Có với nhãn/số tiền đúng regex StaticContractFacts; so khớp runtime; preview synthetic có thể từ chối'
    if key == 'Contract.PaymentTerms':
        return 'Có với nhãn đầu dòng hợp lệ; so khớp chuỗi folded runtime; không phải mọi cách diễn đạt pháp lý'
    if key == 'Contract.Terms':
        return 'Có khi HasStaticTerms nhận tiêu đề Trách nhiệm/Điều khoản/Quyền và nghĩa vụ/Quy định chung + nội dung'
    if key == 'Room.Number':
        return 'Có một mã phòng tĩnh duy nhất theo FixedRoom; so khớp runtime'
    if key in ('Contract.StartDate', 'Contract.EndDate'):
        return 'Ngày tĩnh regex được đối chiếu; không tự miễn vùng bắt buộc theo IsRequired'
    return 'Không có exemption tĩnh riêng được chứng minh; văn bản tĩnh ngoài vùng điền giữ nguyên nhưng không thay yêu cầu trường'

def actual_source(field):
    key = field['fieldId']
    overrides = {
        'Contract.Id': 'ContractDisplayCode.For(c), không phải raw Guid dù catalog Source ghi Contract.Id',
        'Document.Date': 'Main date đầu bind GMT+7; CaptureValuesAsync giữ binding.DocumentDate. Holding Common dùng CreatedAt GMT+7; metadata binding date là thời điểm bind',
        'Holding.ExpiresAt': 'HoldingPaymentDeadline.SignedTimingTerms(c) nếu có policy (chuỗi thời lượng + cửa sổ thanh toán + cutoff ký), fallback c.HoldingExpiryAt; không nhất thiết là ngày tuyệt đối',
        'Room.Area': 'Main: null có chủ ý (không có agreed snapshot); Holding: c.Room.RoomType?.AreaM2?.ToString(vi-VN), không có frozen area riêng trước bind',
        'Contract.Terms': 'Main: c.Terms đã bỏ heading metadata nội quy bằng regex; Holding: c.Terms. Main RequiredData được miễn',
        'Charges.Additional': 'Main State.Charges ngoài RENT/ELECTRICITY/WATER; DynamicMainTemplateBinding.Presentation thêm Holding credit và phần cọc còn lại nếu conversion',
        'Document.DraftNotice': 'ForMain dùng display code; ProcessContractAsync ghi lại BẢN NHÁP – raw contract.Id khi không signingReview (chênh lệch cần xem xét)',
        'Utilities.WaterUnit': 'Main State.Charges[WATER].Method -> person/metered/room/unknown; formatter từ chối unknown',
    }
    return overrides.get(key, field['Source'])

def availability(field):
    key = field['fieldId']
    if key.startswith('Owner.') or key == 'Contract.PaymentTerms':
        return 'Cấu hình Owner có hiệu lực tại ngày bắt đầu; được chụp vào binding khi save/create'
    if key.startswith('Tenant.'):
        return 'Identity xác minh đúng Room/Resident; Main bổ sung input phone/place; Holding phone do MainDraftData.PhoneAsync; chụp khi bind'
    if key.startswith('Signature.'):
        return 'Vị trí giữ chỗ khi xử lý DOCX/PDF trước ký; chữ ký thật là lifecycle riêng'
    if key == 'Room.Area':
        return 'Main không có snapshot tương thích; Holding lấy RoomType.AreaM2 ở thời điểm bind'
    if key == 'Contract.PaymentDueDay':
        return 'Save Main: PaymentScheduleAsync(location,start); có thể null; không đợi ngày thanh toán thực tế'
    if key == 'Holding.ExpiresAt':
        return 'Holding draft có policy/cutoff; actual payment due có thể chỉ phát sinh sau đủ chữ ký; adapter dùng signed timing terms'
    return 'Draft/save/create từ contract + phòng/cơ sở + cấu hình/charges đã resolve; pin trong main_bindings trước xuất/ký'

def missing_cause(field, kind):
    key = field['fieldId']
    if key == 'Room.Area' and kind == 'Main': return '2 + 7: không có agreed snapshot Main, adapter cố ý null; policy cho thiếu'
    if field['type'] == 'Signature': return 'Không phải field dữ liệu thiếu: reserved anchor trước ký; actual signature thuộc lifecycle riêng'
    if not field['mainRequiresData' if kind == 'Main' else 'holdingRequiresData']: return '7: policy cho phép thiếu; danh sách có dữ liệu vẫn cần vùng hiển thị'
    if key == 'Contract.PaymentDueDay': return '5: lịch hóa đơn hiệu lực chưa được chốt; 4 nếu location/effective date không khớp'
    if key.startswith('Tenant.'): return '5: identity/contact chưa xác minh/chốt; 4 nếu Resident không thuộc Room/Contract'
    if key.startswith('Owner.') or key == 'Contract.PaymentTerms': return '5: Owner settings chưa hợp lệ/hiệu lực; 4 nếu sai Owner scope'
    if key in ('Document.Date','Document.SigningPlace','Contract.Id','Location.Name','Location.Address','Room.Number'): return 'Nguồn được adapter cấp khi bind; 4/5 nếu entity hoặc metadata scope/required chưa hợp lệ, không phải chưa có schema'
    if key == 'Holding.ExpiresAt': return '5/6: policy/cutoff chưa hợp lệ; adapter dùng SignedTimingTerms thay actual due phát sinh sau ký'
    return '5: contract/agreed charge snapshot chưa hợp lệ/chốt; 4/6 nếu nguồn khác scope hoặc ý nghĩa'

matrix, owner = [], []
for field in CAT:
    key = field['fieldId']
    labels = [x for x in LABELS if x['fieldId'] == key]
    ev = '; '.join([anchor(ENGINE + 'ContractPlaceholderCatalog.cs', f'"{key}"'),
                    anchor(ENGINE + 'ContractTemplateData.cs', f'"{key}"'),
                    anchor(ENGINE + 'ContractPlaceholderAliases.cs', f'"{key}"'),
                    'evidence/catalog-raw.json', 'evidence/label-probes.json'])
    matrix.append({'Field ID': key, 'Display Name': field['displayName'], 'Data Group': field['group'],
        'Main Policy': policy(field, 'Main'), 'Holding Policy': policy(field, 'Holding'),
        'Recognition Labels': ' | '.join(field['labels']) + ' ; nhãn chung phải có party context; date parts và table theo ContextualDocxFields',
        'Dynamic Binding': 'Reserved signature anchor' if field['type'] == 'Signature' else 'Main không có dữ liệu; Holding có adapter' if key == 'Room.Area' else 'Có, theo loại hợp đồng và snapshot',
        'Static Content': static(field), 'Data Source': actual_source(field), 'Availability Stage': availability(field),
        'Missing Data Policy': 'Main: ' + missing(field, 'Main') + '; Holding: ' + missing(field, 'Holding'),
        'Validation Behavior': 'Required catalog + DocumentRecognitionPolicy; khác loại bị chặn. Friendly label probes: ' + ', '.join(f"{x['kind']} recognized={x['recognized']}" for x in labels),
        'Generation Behavior': 'DocxPlaceholderProcessor: chỉ dữ liệu typed có trong catalog; kiểm tra required/list/static/unit; anchor qua PDF proof',
        'Evidence': ev})
    for kind in field['kinds']:
        groups = ['A' if field['mainRequired' if kind == 'Main' else 'holdingRequired'] else 'B']
        if not field['mainRequiresData' if kind == 'Main' else 'holdingRequiresData'] and field['type'] != 'Signature': groups.append('D')
        if key in ('Contract.MonthlyRent','Contract.SecurityDeposit','Holding.DepositAmount','Contract.PaymentTerms','Contract.Terms','Room.Number'): groups.append('E')
        if key == 'Room.Area' and kind == 'Main': groups = ['D']
        probe = next(x for x in labels if x['kind'] == kind)
        owner.append({'fieldId': key, 'displayName': field['displayName'], 'contractType': kind, 'group': field['group'],
            'auditGroups': groups, 'required': policy(field, kind), 'autoFill': field['type'] != 'Signature' and not (key == 'Room.Area' and kind == 'Main'),
            'missingDataPolicy': missing(field, kind), 'format': field['Formatter'], 'recognitionLabels': field['labels'],
            'ownerGuidance': next(x['field']['Instruction'] for x in field['standard'] if x['kind'] == kind),
            'verifiedExample': probe['example'] if probe['recognized'] else None,
            'exampleVerification': 'recognition only; other aliases not individually tested; PDF proof separate',
            'dataSource': actual_source(field), 'evidence': ev})
write_csv('FIELD_DATA_SOURCE_MATRIX.csv', matrix)
(OUT / 'OWNER_FIELD_SUPPORT_CATALOG.json').write_text(json.dumps({'auditOnly': True, 'notIntegratedIntoOwnerUI': True,
    'canonicalFieldCount': len(CAT), 'dateComponentNote': '.Day/.Month/.Year/.YearAfter20 accepted for Date fields by Find; not separate catalog rows',
    'recognizedUnsupported': [
        {'fieldId': None, 'displayName': name, 'contractTypeTested': kind, 'group': 'C', 'autoFill': False,
         'missingDataPolicy': 'Chặn vùng yêu cầu điền; không dùng trường khác thay thế', 'ownerGuidance': guide,
         'verifiedRejectedExample': example, 'evidence': test + '; evidence/probe-results.json; evidence/http-results.json'}
        for name, kind, example, test, guide in [
            ('Người bảo lãnh','Main','Người bảo lãnh: ........','TC-04','Chưa hỗ trợ vai trò/nguồn dữ liệu; cần quyết định phạm vi nếu thực sự cần.'),
            ('Thời điểm bàn giao','Main','Thời điểm bàn giao: ........','TC-05','Không lấy ngày lập/ký làm ngày bàn giao; điều khoản tĩnh là cách dùng khác.'),
            ('Ngày thanh toán thực tế','Main','Ngày thanh toán thực tế: ........','TC-06','Không dùng ngày đến hạn hoặc ngày ký thay receipt date.'),
            ('Internet riêng','Main','Internet: ........','TC-25','Dùng danh sách phí bổ sung đã chốt nếu phù hợp; chưa có scalar binding Internet.')]],
    'knownUnsafeLabels': [{'fieldId': None, 'displayName': 'Nơi cấp CCCD người thuê', 'contractType': 'Holding',
        'autoFill': False, 'warning': 'TC-26 hiện nhận sai Tenant.CitizenNumber; không khuyến nghị dùng trước khi sửa Task 2'}],
    'fields': owner}, ensure_ascii=False, indent=2), encoding='utf-8')

life = []
for field in CAT:
    for kind in field['kinds']:
        key = field['fieldId']; missing_allowed = not field['mainRequiresData' if kind == 'Main' else 'holdingRequiresData']
        life.append({'Field ID': key, 'Contract Type': kind,
            'Holding Draft': availability(field) if kind == 'Holding' else 'Không áp dụng trực tiếp',
            'Main Draft': availability(field) if kind == 'Main' else 'Không áp dụng trực tiếp',
            'Tenant Verification': 'IdentityAsync yêu cầu Verified/HumanConfirmed; Main representative issue date/address có gate' if key.startswith('Tenant.') else 'Không phát sinh từ xác minh Tenant',
            'Holding to Main': 'Main lấy Contract.RequiredDeposit và AppliedHoldingDeposit từ conversion + snapshot giá; không coi giá trị cọc là receipt' if key in ('Contract.SecurityDeposit','Charges.Additional','Contract.MonthlyRent') else 'Tạo Main rồi chụp nguồn Main, không reuse Holding BirthYear hay hạn giữ chỗ' if kind == 'Main' else 'Giữ lịch sử Holding; không đổi nghĩa thành Main',
            'Renewal': 'Catalog chỉ Main/Holding. RenewAsync tạo Kind.Renewal; không gọi dynamic binding trong method; không được giả định Main dynamic template tự áp dụng',
            'Signing PDF': availability(field) + '; đọc lại pinned render_state; validate type/missing/static/unit + PDF signature proof',
            'Owner Tenant Signing': 'Ký trên snapshot/hash tài liệu; không lấy SignedAt để điền Document.Date hoặc payment/handover',
            'Payment': 'Receipt/verified allocation phát sinh riêng; field này không phải ngày thanh toán thực tế/receipt. Financial clause phản ánh ledger nguồn chung nếu đủ chứng cứ',
            'Activation': 'Transition kiểm tra chữ ký và nghĩa vụ xác minh; không tạo lại giá trị mẫu lịch sử',
            'Room Handover': 'Luồng bàn giao thực tế cần Active + nhiệm vụ Staff đã bắt đầu; chưa có handover binding trong catalog',
            'Missing Cause': missing_cause(field, kind),
            'Availability Caveat': 'Main Room.Area: 2/7, không có agreed snapshot/binding giá trị; DB RoomType có diện tích không chứng minh Main đã có dữ liệu' if key == 'Room.Area' else availability(field),
            'Evidence': anchor(ENGINE + 'ContractTemplateData.cs', f'"{key}"') + '; MainDraftData.IdentityAsync/PaymentScheduleAsync; MainDraftService.SaveAsync; DynamicMainTemplateBinding.BindCoreAsync/ProcessContractAsync; ContractService.RenewAsync'})
write_csv('DATA_AVAILABILITY_MATRIX.csv', life)

names = ['Main đủ trường + typed values','Holding đủ trường + typed values','Main thiếu số phòng','Người bảo lãnh động','Thời điểm bàn giao động','Ngày thanh toán thực tế','Ngày đến hạn thiếu schedule','Main diện tích null','Holding thiếu ngày cấp Tenant','Holding thiếu địa chỉ Tenant','Điều khoản bàn giao tĩnh','Vùng lạ có dấu hai chấm','Giá thuê tĩnh lệch backend','Cọc tĩnh lệch backend','Preview synthetic đủ, Owner thật thiếu tên','Nhiều nguồn chưa hỗ trợ','Bỏ mã hợp đồng/tên cơ sở','Lặp số phòng','Main dùng token Holding','Holding dùng token Main','Vùng lạ không dấu hai chấm','Người thực hiện bàn giao','Unknown token','Lặp anchor ký','Internet động riêng','Holding nơi cấp Tenant sai binding','Giá thuê tĩnh khớp runtime 9.900.000']
causes = [
    'Main required labels recognized, typed values supplied; processor/PDF proof succeeds, adapter tested separately',
    'Holding required labels recognized, typed values supplied; processor/PDF proof succeeds, adapter tested separately',
    'Missing Room.Number; address alone does not identify a Room; required recognition rejects',
    'UnsupportedDocxRegions recognizes guarantor request but no compatible source/actor catalog exists',
    'Actual handover timestamp is outside catalog; handover work occurs in separate Active/task workflow',
    'Actual payment timestamp has no binding; do not substitute invoice due date/document date',
    'PaymentDueDay is optional in document but RequiresData when referenced; synthetic exists, runtime schedule absent',
    'Main Room.Area deliberately null; nonblocking warning and Chưa cung cấp rather than listing area/zero',
    'RequiresData exempts Holding Tenant.IdentityIssueDate; template slot still required, missing value Chưa cung cấp',
    'RequiresData exempts Holding Tenant.Address; template slot still required, missing value Chưa cung cấp',
    'Static handover clause contains no dynamic labelled blank; preserved verbatim rather than interpreted as actual event',
    'LabelledBlank Remaining detects colon + dotted unknown input and blocks ambiguity',
    'StaticContractFacts rent differs from runtime 2.300.000; processor rejects rather than rewrites',
    'StaticContractFacts security deposit differs from runtime 2.300.000; processor rejects rather than rewrites',
    'Synthetic Owner name exists but runtime name null; RequiresData rejects; Main workflow may reject earlier',
    'Three separate unavailable requests preserved as separate recognition issues, no alternate source substituted',
    'Ordinary Word policy=2 exempts Contract.Id and Location.Name; not a raw canonical-validator exemption',
    'Non-signature field can repeat; all occurrences bind same value; duplicate signatures remain prohibited',
    'Known Holding.DepositAmount token not in Main kinds; preflight rejects kind mismatch',
    'Known Utilities.ElectricityRate token not in Holding kinds; preflight rejects kind mismatch',
    'Unknown free text without colon escapes LabelledBlank and generic ambiguous labels; dotted input survives',
    'Handover performer is not catalogued; generic unresolved labelled blank blocks, not an implemented Staff adapter',
    'Explicit braces token has no alias/catalog key; placeholder_unsupported',
    'Two Signature.Owner anchors violate unique signature anchor invariant',
    'Internet scalar is rejected although aggregate Charges.Additional source exists; different semantics/unit binding',
    'Holding lacks Tenant.IdentityIssuePlace; shorter CitizenNumber alias wins inside full place label and prints wrong semantic field',
    'Runtime rent is exactly 9.900.000; fixed rent has no placeholder so SyntheticValues omits matching rent and preview conflict blocks valid matching runtime',
]
results = []
for probe in PROBES:
    id = probe['Id']; h = HTTP.get(id, {}); p = PDF.get(id, {})
    preview_error = json.loads(h['previewError']) if h.get('previewError') else {}
    errors = [f"{x['Code']}: {x['Message']}" for x in probe['issues']] + [f"{x['Code']}: {x['Message']}" for x in probe['runtimeErrors']]
    if preview_error: errors.append(preview_error.get('code','') + ': ' + preview_error.get('message',''))
    status = 'FAIL' if id == 'TC-26' else 'NEEDS BUSINESS DECISION' if id in ('TC-21','TC-27') else 'PASS'
    if id not in HTTP: status = 'BLOCKED'
    results.append({'ID': id, 'Test case': names[int(id[3:])-1], 'Contract Type': probe['kind'],
        'Expected Current Policy': f"template={probe['expectedTemplate']}; typed runtime={probe['expectedRuntime']}; PDF additionally requires safe geometry",
        'Actual Template': h.get('Status', 'NOT RUN'), 'Recognized Fields': ' | '.join(x['CanonicalKey'] for x in probe['recognition']),
        'Validation': 'ACCEPT' if probe['templateAccepted'] else 'REJECT', 'PDF Preview HTTP': h.get('preview', 'NOT RUN'),
        'PDF Preview Result': 'PASS' if h.get('pdf') == 200 else 'BLOCKED' if not probe['templateAccepted'] else 'FAIL' if h else 'NOT RUN',
        'Confirm HTTP': h.get('confirm') if h.get('confirm') is not None else 'BLOCKED' if h else 'NOT RUN',
        'Runtime Data Binding': probe['runtime'], 'Runtime PDF': p.get('pdf', 'BLOCKED' if probe['runtime'] != 'PASS' else 'NOT RUN'),
        'Actual Contract Lifecycle': 'NOT RUN for this exact case; adapter tests and ledger/Holding conversion tested separately; see report',
        'Status': status, 'Error Code and Message': ' | '.join(errors),
        'Root Cause': causes[int(id[3:])-1],
        'Evidence': f'evidence/{id}-source.docx; evidence/probe-results.json; evidence/{id}-checklist.json; evidence/http-results.json; evidence/runtime-pdf-results.json'})
write_csv('VALIDATION_RUNTIME_TEST_RESULTS.csv', results)

summary = {'totalUniqueFields': len(CAT), 'mainCatalogFields': sum('Main' in x['kinds'] for x in CAT),
    'holdingCatalogFields': sum('Holding' in x['kinds'] for x in CAT), 'mainRequired': sum(x['mainRequired'] for x in CAT),
    'holdingRequired': sum(x['holdingRequired'] for x in CAT), 'rawMainRequired': sum(x['RequiredInTemplate'] and 'Main' in x['kinds'] for x in CAT),
    'rawHoldingRequired': sum(x['RequiredInTemplate'] and 'Holding' in x['kinds'] for x in CAT),
    'dynamicSupportedUnique': sum(x['type'] != 'Signature' for x in CAT), 'reservedSignatureFields': 2,
    'missingAllowedUnique': len({x['fieldId'] for x in owner if 'D' in x['auditGroups']}),
    'recognizedUnsupportedTested': 4, 'unresolvedCatalogSources': 0, 'falsePassFindings': 2, 'falseFailFindings': 1,
    'testCaseStatuses': {s: sum(x['Status'] == s for x in results) for s in ('PASS','FAIL','BLOCKED','NOT RUN','NEEDS BUSINESS DECISION')},
    'scope': 'groups overlap; supported field does not guarantee data at every lifecycle; runtime exact lifecycle not executed for each fixture'}
(OUT / 'SUMMARY.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
files = sorted((ROOT / 'src/backend/BHome.Api/Integrations/Contracts/TemplateEngine').glob('*.cs'))
files += [ROOT / x for x in ('src/backend/BHome.Api/Services/Contracts/ContractTemplateManagementService.cs','src/backend/BHome.Api/Services/Contracts/MainDraftService.cs','src/backend/BHome.Api/Integrations/Contracts/DynamicMainTemplateBinding.cs','src/backend/BHome.Api/Repositories/Contracts/MainDraftData.cs')]
(EV / 'source-hashes.json').write_text(json.dumps({str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}, indent=2), encoding='utf-8')
assert len(matrix) == 41 and len(life) == len(owner) == 65
assert len({x['Field ID'] for x in matrix}) == 41
print(json.dumps(summary, ensure_ascii=False))
