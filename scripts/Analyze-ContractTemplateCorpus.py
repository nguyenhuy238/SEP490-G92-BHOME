"""Read-only evidence analysis. Does not modify DOCX, source policies or databases."""
import csv
import hashlib
import json
import re
import zipfile
from collections import Counter
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/contract-template-hardening/corpus-analysis'
EVIDENCE = OUT / 'evidence'
read = lambda p: json.loads(p.read_text(encoding='utf-8-sig'))
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'

def paragraphs(path):
    try:
        with zipfile.ZipFile(path) as package:
            document = ET.fromstring(package.read('word/document.xml'))
        tables = list(document.iter(W + 'tbl'))
        parents = {child: parent for parent in document.iter() for child in parent}
        output = []
        for index, p in enumerate(document.iter(W + 'p')):
            text = ''.join((node.text or '') if node.tag == W + 't' else '\t' if node.tag == W + 'tab' else '\n' if node.tag == W + 'br' else '' for node in p.iter())
            node = p; cell = row = table = None
            while node in parents:
                node = parents[node]
                if node.tag == W + 'tc' and cell is None: cell = node
                if node.tag == W + 'tr' and row is None: row = node
                if node.tag == W + 'tbl' and table is None: table = node
            location = f'đoạn {index + 1}'
            if table is not None and row is not None and cell is not None:
                location += f', bảng {tables.index(table)+1}, hàng {list(table.findall(W+"tr")).index(row)+1}, cột {list(row.findall(W+"tc")).index(cell)+1}'
            output.append({'index': index, 'location': location, 'text': text})
        return output
    except (zipfile.BadZipFile, ET.ParseError, KeyError): return []

def main():
    manifest = read(ROOT / 'docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json')
    source_hashes = read(OUT / 'SOURCE_HASHES.json')
    primary = {'02':'D','05':'E','06':'E','07':'E','08':'D','12':'C','18':'C','19':'D','20':'D','21':'B','23':'D','24':'E','26':'F','27':'F','28':'F','29':'F','30':'D'}
    causes = {
        'A': 'Mẫu thuê phòng có cấu trúc/nhãn được nhận diện; thiếu các vùng PaymentTerms/điện/nước mà policy hiện tại bắt buộc. Chưa có bằng chứng các vùng này đều phải có riêng trong DOCX.',
        'B': 'Thiếu cả phần bên thuê; thiếu identity/role không chỉ là alias. Không được suy ra người thuê từ bên cho thuê.',
        'C': 'Có vùng hợp lệ nhưng recognizer chưa giải quyết: tab kèm đơn vị (12), tên vai trò CHỦ NHÀ/NGƯỜI THUÊ không đủ liên kết A/B tại chữ ký (18).',
        'D': 'Yêu cầu nguồn/ý nghĩa chưa tương thích adapter hoặc catalog. Phân biệt nguồn có ở backend nhưng chưa bind với nguồn chưa tồn tại.',
        'E': 'Mô hình tài sản/đồng thuê/bảo lãnh cần BA hoặc Owner quyết định; không coi toàn bộ là lỗi recognizer.',
        'F': 'Không có hợp đồng DOCX văn bản có thể xử lý an toàn: rỗng, giả DOCX, scan hoặc ZIP hỏng; từ chối đúng thiết kế.',
    }
    solutions = {
        'A': 'BA chốt ma trận document-required; sau phê duyệt hỗ trợ điều khoản tĩnh/không áp dụng theo dữ liệu thật, không bỏ required vô điều kiện.',
        'B': 'Bổ sung thông tin người thuê từ quy trình hợp lệ; không tự sinh hoặc mượn dữ liệu.',
        'C': 'Rule tổng quát bounded-tab + unit suffix và role-definition graph; test âm bên A/B không khai báo/chữ ký mơ hồ.',
        'D': 'Chốt semantic/source, snapshot và điều kiện referenced-required trước mở rộng adapter; không lấy deadline hoặc tin đăng thay thế.',
        'E': 'Quyết định scope và actor/signer trước thiết kế; giữ chặn vùng chưa xác định.',
        'F': 'Giữ reject; Owner chọn DOCX văn bản hợp lệ; không dùng AI/OCR hoặc sửa fixture.',
    }
    cases=[]; rows=[]
    for item, check in zip(manifest, source_hashes):
        id=item['id']; directory=EVIDENCE/id
        r=read(directory/'recognition.json'); x=read(directory/'execution.json')
        original=Path('C:/FPT/BHOME_Phase1_30_mau')/item['file']
        assert hashlib.sha256(original.read_bytes()).hexdigest()==item['sha256']==check['sha256']
        issues=r['RecognitionIssues'] or []; errors=r['Validation']['Errors']; cls=primary.get(id,'A')
        missing=[e['Placeholder'] for e in errors if e['Code']=='placeholder_required']
        download=read(directory/'original-download.json') if (directory/'original-download.json').exists() else None
        safe_reject=cls=='F' and not r['IsValid'] and x['confirmStatus']!=200
        status='SAFE_REJECTION_PASS' if safe_reject else 'NEEDS_BUSINESS_DECISION' if cls=='E' else 'BLOCKED_NOT_USABLE'
        case={'id':id,'file':item['file'],'kind':r['Kind'],'classification':cls,'missing':missing,'issues':issues,'errors':errors,
              'recognized':r['RecognizedFields'],'execution':x,'paragraphs':paragraphs(original),'finalStatus':status,
              'originalHashPreserved':bool(download and download['Preserved'] and download['Sha256'].lower()==item['sha256'])}
        cases.append(case)
        rows.append(dict(FileName=item['file'],ContractType=r['Kind'],Classification=cls,
            BusinessEligibility='OUT_OF_SCOPE_OR_DECISION' if cls=='E' else 'NOT_A_USABLE_TEXT_CONTRACT' if cls=='F' else 'ROOM_RENTAL_DOMAIN_ONLY_NOT_DOCUMENT_APPROVAL',
            UploadResult=f"HTTP {x['UploadStatus']}",RecognitionResult='VALID' if r['IsValid'] else 'BLOCKED',
            RecognizedFields='; '.join(sorted(set(f['CanonicalKey'] for f in r['RecognizedFields']))),
            MissingRequiredFields='; '.join(missing),UnsupportedFields='; '.join(sorted(set(i.get('Field') or i['Code'] for i in issues))),
            ErrorCount=len(errors)+sum(i['Blocking'] for i in issues),WarningCount=sum(not i['Blocking'] for i in issues),
            PreviewResult=f"HTTP {x['previewStatus']} / {x['processing']}" if x['previewStatus'] else 'NOT RUN',
            ConfirmResult=f"HTTP {x['confirmStatus']}" if x['confirmStatus'] else 'NOT RUN',
            OriginalHashPreserved=case['originalHashPreserved'],RootCause=causes[cls],ProposedSolution=solutions[cls],FinalStatus=status))
    assert len(rows)==30
    with (OUT/'TEMPLATE_TEST_RESULTS.csv').open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=list(rows[0])); writer.writeheader(); writer.writerows(rows)
    groups={
        'Thiếu vùng PaymentTerms theo validator':[c for c in cases if 'Contract.PaymentTerms' in c['missing'] and c['classification']!='F'],
        'Thiếu vùng điện/nước theo validator':[c for c in cases if set(c['missing']) & {'Utilities.ElectricityRate','Utilities.WaterRate'} and c['classification']!='F'],
        'Giới hạn nhận diện có evidence':[c for c in cases if c['id'] in ['12','18']],
        'Nguồn/catalog/adapter không tương thích trong phạm vi':[c for c in cases if c['classification']=='D'],
        'Thiếu actor bắt buộc':[c for c in cases if c['classification']=='B'],
        'Ngoài phạm vi hoặc quyết định scope':[c for c in cases if c['classification']=='E'],
        'Từ chối kỹ thuật/an toàn đúng thiết kế':[c for c in cases if c['classification']=='F'],
    }
    metrics={'total':30,'wellFormedPackage':sum(i['validPackage'] for i in manifest),'processableTextContracts':26,
        'classificationCounts':dict(sorted(Counter(c['classification'] for c in cases).items())),
        'roomRentalScope':22,'scopeWithMissingTenant':1,'supportedUsable':sum(c['execution']['confirmStatus']==200 and c['execution']['processing']=='PDF_RENDERED' for c in cases),
        'safeRejections':sum(c['finalStatus']=='SAFE_REJECTION_PASS' for c in cases),
        'recognizerLimitKnown':2,'sourceOrAdapterInScope':6,'businessDecisionsScope':4,
        'validatorOverreachConfirmed':0,'validatorDocumentPolicyNeedsDecision':20,
        'fullyGeneratedRealContractOriginalCorpus':0,'originalDownloadsHashVerified':sum(c['originalHashPreserved'] for c in cases),
        'supportRateDenominator':22,'supportRateNumerator':0,
        'notes':['A là đúng loại nghiệp vụ, không phải phê duyệt nội dung pháp lý hoặc PASS engine.', 'B..F là nguyên nhân chính; nguyên nhân phụ vẫn xuất trong CSV/issue evidence.', 'Nhóm lỗi có thể chồng lấn; 0 quá mức đã xác nhận không có nghĩa validator đúng, mà chưa có quyết định BA về các yêu cầu hiển thị.', 'Tất cả mẫu được thử upload/preview/confirm; generation bị chặn không đồng nghĩa đã test đầy đủ đường tạo hợp đồng.']}
    (OUT/'METRICS.json').write_text(json.dumps(metrics,ensure_ascii=False,indent=2),encoding='utf-8')
    (OUT/'CASE_DETAILS.json').write_text(json.dumps(cases,ensure_ascii=False,indent=2),encoding='utf-8')
    lines=['# Evidence lỗi theo nhóm','','Mọi số đoạn là index gốc + 1, gồm paragraph trong bảng; vị trí do XML gốc, không suy từ tên file. Thiếu vùng bắt buộc là evidence âm: không bịa trích dẫn cho trường không tồn tại.','']
    for name, members in groups.items():
        lines += [f'## {name} — {len(members)} mẫu','']
        for c in members:
            lines += [f"### {c['id']} — {c['file']}",'',f"Missing: {', '.join(c['missing']) or 'không'}."]
            for issue in c['issues']:
                p=next((p for p in c['paragraphs'] if p['index']==issue.get('Order')),None)
                lines += [f"- {p['location'] if p else 'vị trí không có'}; field hiện tại `{issue.get('Field') or 'chưa xác định'}`; {issue['Code']}: {json.dumps(issue.get('OriginalText'),ensure_ascii=False)}"]
            if not c['issues']:
                for p in c['paragraphs']:
                    if re.search(r'Điều 2|Giá thuê|Tiền đặt cọc|Ngày thanh toán|Tiền điện|Tiền nước',p['text'],re.I):
                        lines += [f"- {p['location']}: {json.dumps(p['text'],ensure_ascii=False)}"]
            lines += ['']
    (OUT/'ROOT_CAUSE_EVIDENCE.md').write_text('\n'.join(lines),encoding='utf-8')
    probes=read(OUT/'POLICY_PROBES.json')
    lines=['# Audit toàn bộ field catalog','','Nguồn kiểm kê: POLICY_PROBES.json chạy từ API assembly hiện tại, ContractTemplateData, MainDraftService, HoldingDepositRenderer, DynamicMainTemplateBinding và catalog source. Đây là audit, không đổi catalog.','',
           '## Ba mức bắt buộc','','Backend cần actor/Room/ngày/giá/điều kiện và dữ liệu identity đủ điều kiện theo service; điều này không chứng minh mọi giá trị phải có vùng riêng trong Word. RequiredInTemplate là policy hiện tại; DocumentRecognitionPolicy có ngoại lệ. RequiredWhenReferenced/RequiresData chỉ áp dụng khi token xuất hiện, có ngoại lệ theo kind. Các list có dữ liệu không được silently omit.','',
           'Snapshot: Main settings/identity/charges/payment schedule chụp vào draft/binding encrypted theo contract; Holding adapter dùng contract/owner/identity đưa vào binding nếu dynamic enabled. Một hàm adapter nhận live object tự nó không bảo đảm bất biến. Room.Area Main luôn null; Holding chỉ đọc RoomType.AreaM2 nếu navigation có dữ liệu, không bảo đảm đường Compact24 hydrate. Document.Date và DraftNotice có chính sách riêng.','',
           'Căn cứ SRS UC-14/15 là đúng actor, identity/occupants, Room, giá/utility/fees/terms, review/signing; không tìm thấy trong các đoạn UC/GBR liên quan một ma trận bắt buộc từng ô Word như catalog. Không suy diễn yêu cầu pháp lý bổ sung.','']
    for f in probes['Fields']:
        key=f['Key']; p=f['Presentation']; required=f['RequiredInTemplate']
        doc='Có theo catalog' if required else 'Không bắt xuất hiện'
        if key in ['Contract.Id','Location.Name']: doc+='; nhận diện policy 2 miễn yêu cầu xuất hiện'
        if key=='Contract.Terms':doc+='; miễn khi HasStaticTerms nhận heading được hỗ trợ, giới hạn không hiểu pháp lý tự do'
        if key=='Contract.PaymentTerms':doc+='; miễn khi nhận ra điều kiện tĩnh có nhãn, render đối chiếu backend'
        if key in ['Contract.MonthlyRent','Contract.SecurityDeposit','Holding.DepositAmount']:doc+='; miễn vùng động khi số tiền cố định đúng pattern, render đối chiếu'
        if key=='Room.Number':doc+='; số phòng cố định duy nhất có thể thay vùng điền, render kiểm tra'
        snapshot='Main: data binding encrypted + draft state; Holding: binding theo contract khi dynamic enabled'
        if key=='Room.Area':snapshot='Main: KHÔNG có agreed area snapshot, adapter null; Holding: Room.RoomType.AreaM2, phụ thuộc hydrate; public listing không tương thích'
        if key=='Contract.PaymentDueDay':snapshot='MainDraftState.PaymentSchedule chứa LocationId/EffectiveOn/DueDay/DueMonthOffset/Version; snapshot null ở draft cũ, không fallback'
        if key.startswith('Signature.'):snapshot='Anchor/geometry trong PDF, KHÔNG phải bằng chứng ký; signing evidence ở workflow riêng'
        backend='Không phải prerequisite độc lập để tạo backend contract; tùy service/kind' if not required else 'Service cần dữ liệu liên quan theo kind; không tương đương yêu cầu hiển thị Word'
        if key in ['Owner.FullName','Owner.DateOfBirth','Owner.CitizenNumber','Owner.IdentityIssueDate','Owner.IdentityIssuePlace','Owner.Address','Owner.Phone','Contract.PaymentTerms']:backend='Owner settings validator yêu cầu không rỗng/hợp lệ (MainDraftService.SetSettings); Holding đọc owner settings riêng'
        if key in ['Contract.Id','Location.Name','Document.Date','Document.SigningPlace','Document.DraftNotice']:backend='Backend tự xác định/sinh/đọc từ scope; không yêu cầu Owner nhập placeholder'
        if key.startswith('Tenant.'):
            backend='Main PrepareCore: HumanConfirmed + FullName + DOB cho occupants; representative cần CCCD 12 chữ số, DateOfIssue và ResidentialAddress. TenantPlaceOfIssue là supplement nullable-content theo input validation, không đồng nghĩa document-required. Holding kiểm tra Resident eligibility theo workflow riêng.'
        if key=='Tenant.Phone':backend='Main Save: dùng phone đã lưu; nếu chưa có, Owner phải cung cấp phone normalize hợp lệ, Staff có nhánh cho phép rỗng. Document display vẫn optional; không đồng nhất với phone input gate.'
        if key in ['Contract.StartDate','Contract.EndDate']:backend='Main ValidatePeriod yêu cầu khoảng thời gian hợp lệ; Holding có tenancy dates khác ngày bắt đầu giữ chỗ. Không được mượn ngày sự kiện thay thế.'
        if key in ['Contract.MonthlyRent','Contract.SecurityDeposit','Holding.DepositAmount']:backend='Contract/pricing/deposit policy backend xác định; kiểm tra amount/VND và snapshot. Không lấy số tiền tĩnh trong Word làm nguồn để ghi ngược backend.'
        if key in ['Utilities.ElectricityRate','Utilities.WaterRate','Charges.Additional','Utilities.WaterUnit']:backend='Main PrepareCore resolve effective policy charges, thiếu required charge tạo blocker; adapter lấy Rate/Method của charge tương ứng. Không phải mọi field phải có ô riêng trong Word theo SRS đã đối chiếu.'
        if key in ['Contract.PaymentDueDay','Contract.RentPaymentPeriods']:backend='RentPaymentPeriods được AdvanceRentPlan kiểm tra; PaymentSchedule là snapshot nullable, draft cũ có thể không có. Nếu template tham chiếu ngày đến hạn mà thiếu snapshot: render chặn, không tự thêm calendar.'
        if key=='Holding.ExpiresAt':backend='Nguồn Contract.HoldingExpiryAt; có thể null trước full-payment confirmation theo lifecycle hiện tại. Required referenced trong renderer không chứng minh giá trị luôn có ở mọi giai đoạn; cần BD-03.'
        if key.startswith('Signature.'):backend='Owner/Tenant signing evidence thuộc workflow/provider; anchor chỉ là tọa độ để ký và không chứng minh chữ ký đã hoàn tất.'
        empty=f"Main RequiresData={f['MainRequiresData']}; Holding RequiresData={f['HoldingRequiresData']}; khi bắt buộc: placeholder_data_required; nếu optional: {f['EmptyValue']!r}."
        if key=='Room.Area':empty="Main: 'Chưa cung cấp' khi null; WARNING chỉ với vùng nhãn diện tích được phát hiện, không có gate riêng trước ký. Holding: empty string nếu thiếu. Cần quyết định giai đoạn phát hành."
        if key in ['Charges.Additional','Occupants.Names']:empty+=' List nonempty nhưng không có vùng => placeholder_data_would_be_omitted.'
        lines += [f'## {p["Label"]} — `{key}`','',f'- Alias: {", ".join(p["Aliases"]) or "không alias bổ sung"}; canonical key cũng được hỗ trợ.',f'- Kiểu/phạm vi: {f["Type"]}; {", ".join(f["Kinds"])}.',f'- Nguồn catalog: `{f["Source"]}`.',f'- Snapshot: {snapshot}.',f'- Bắt buộc backend: {backend}.',f'- Bắt buộc tài liệu: {doc}.',f'- Không nhận diện: nếu required theo policy thì placeholder_required; nếu optional thì không có vùng không tự chèn; blank chưa rõ vẫn có thể recognition_ambiguous.',f'- Nhận diện nhưng thiếu nguồn: {empty}',f'- Điều kiện catalog: {f["RequiredDataCondition"]}.','- Căn cứ implementation: ContractPlaceholderCatalog.Build/RequiresData, DocumentRecognitionPolicy.IsRequired, ContractTemplateData, DocxPlaceholderProcessor.Process.','']
    lines += ['## Những thứ không có field tương đương riêng','','Không có enum PaymentMethod trong catalog: Contract.PaymentTerms là văn bản điều kiện, không được suy ra phương thức từ ngày trả tiền. Không có ElectricityUnit độc lập (đơn vị thường ở mẫu). Không có actual-payment date, ngày giao cọc, guarantor, balcony area, card code, scheduled handover field. Charges.Additional có list phí nhưng chưa có field ổn định cho từng nhãn Internet/rác/xe và đơn vị theo xe không được tự đổi. Date Day/Month/Year/YearAfter20 là projection cùng nguồn Date, không phải nguồn backend mới.','']
    (OUT/'FIELD_CATALOG_AUDIT.md').write_text('\n'.join(lines),encoding='utf-8')
    print(json.dumps(metrics,ensure_ascii=False))

if __name__=='__main__': main()
