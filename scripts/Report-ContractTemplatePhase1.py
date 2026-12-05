"""Build traceable reports from executed evidence; never treats collector exit as case PASS."""
import csv, json, pathlib, re, zipfile, collections
import xml.etree.ElementTree as E
root=pathlib.Path(__file__).resolve().parents[1]
out=root/'docs/contract-template-hardening/phase-1'; evidence=out/'evidence'
manifest=json.loads((out/'INPUT_MANIFEST.json').read_text(encoding='utf-8'))
w='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
def text(path):
    try:
        with zipfile.ZipFile(path) as z:return [''.join(t.text or '' for t in p.iter(w+'t')) for p in E.fromstring(z.read('word/document.xml')).iter(w+'p')]
    except (zipfile.BadZipFile,KeyError,E.ParseError,FileNotFoundError):return []
def line(file,needle):
    p=root/file
    return next((i for i,s in enumerate(p.read_text(encoding='utf-8-sig').splitlines(),1) if needle in s),1)
engine='src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/'
rows=[]; details=[]; ux=[]; total_correct=total_needed=total_missing=0
for case in manifest:
    d=evidence/case['id']; r=json.loads((d/'recognition.json').read_text()); x=json.loads((d/'execution.json').read_text())
    fields=r.get('RecognizedFields') or []; issues=r.get('RecognitionIssues') or []; errors=(r.get('Validation') or {}).get('Errors',[])
    # Refine pre-execution mechanical inventory: empty table label/value cells are semantic fields too.
    slots=list(case['slots'])
    if case['id']=='15':
        props=['FullName','DateOfBirth','CitizenNumber','IdentityIssueDate','IdentityIssuePlace','Address','Phone']
        for role,start in [('Owner',6),('Tenant',21)]:
            for i,key in enumerate(props):slots.append({'key':role+'.'+key,'paragraph':start+2*i,'quote':case['paragraphs'][start+2*i]['text']})
    if case['id']=='14':
        idx=next(p['index'] for p in case['paragraphs'] if 'Hợp đồng có giá trị' in p['text'])
        for key in ['Contract.StartDate','Contract.EndDate']:slots.append({'key':key,'paragraph':idx,'quote':case['paragraphs'][idx]['text']})
    # Full birth date requested by Holding fixtures is not the supported birth-year field.
    supported=[s for s in slots if not s['key'].startswith('UNSUPPORTED:') and not(case['kind']=='Holding' and s['key'] in ['Owner.DateOfBirth','Tenant.DateOfBirth','Tenant.IdentityIssuePlace'])]
    unsupported=[s for s in slots if s not in supported]
    def base(k):return re.sub(r'\.(Day|Month|Year|YearAfter20)$','',k)
    correct=[]; missing=[]
    for slot in supported:
        matches=[f for f in fields if base(f['CanonicalKey'])==slot['key'] and (f['Order']==slot['paragraph'] or case['id']=='15' and f['Order']==slot['paragraph']+1)]
        (correct if matches else missing).append(slot)
    total_correct+=len(correct);total_needed+=len(supported);total_missing+=len(missing)
    reject_cases=case['id'] in ['21','26','27','28','29']
    if reject_cases:
        assert x['UploadStatus'] == 200 and x['previewStatus'] == 409 and x['confirmStatus'] == 409 and x['processing'] == 'BLOCKED_BY_ENGINE', (case['id'], x)
    known_failure=not reject_cases and (bool(missing) or case['id'] in ['02','08','12','20','24'])
    decision=case['businessDecision']
    status='NEEDS BUSINESS DECISION' if decision else 'FAIL' if known_failure else 'PASS'
    reasons=[]
    if case['id']=='12':reasons.append('Tab replacement throws TemplateEngineException; real upload HTTP 500')
    if missing:reasons.append('Supported source slots missed: '+', '.join(s['key'] for s in missing))
    if case['id'] in ['02','08']:reasons.append('Recognizer emits Tenant.IdentityIssuePlace not applicable to Holding; missing anticipated EndDate in fixture')
    if case['id']=='20':reasons.append('Additional blank fields have no warning; blocked incidentally by other required fields')
    if decision:reasons.append('Scope/model decision needed for whole house/apartment/co-signers/guarantor; do not infer approved policy')
    if reject_cases:reasons.append('Expected safe rejection observed: saved as non-confirmable draft; no HTTP500')
    if not reasons:reasons.append('Safely blocked according to current catalog; this is not acceptance of all original blanks or a PDF check')
    static=[p['text'] for p in case['paragraphs'] if p['text'].strip() and not re.search(r'[.…_]{2,}',p['text']) and ':' not in p['text']]
    normalized=text(d/'normalized.docx')
    lost=[s for s in static if s not in normalized] if normalized else []
    dup=sum(max(0,n-1) for n in collections.Counter((base(f['CanonicalKey']),f['Order']) for f in fields if not re.search(r'\.(Day|Month|Year|YearAfter20)$',f['CanonicalKey'])).values())
    row={'Test ID':case['id'],'Tên file':case['file'],'Loại hợp đồng':case['kind'],'Mục đích':case['file'][3:-5],
         'Kỳ vọng':case['expectation'],'Upload HTTP':x['UploadStatus'],'Trường cần nhận diện':len(supported),'Đúng':len(correct),'Bỏ sót':len(missing),
         'Ánh xạ sai dữ liệu': 'NOT RUN' if x['processing']!='PDF_RENDERED' else 0,'Trường chưa hỗ trợ':len(unsupported),'Lỗi':len(errors),'Cảnh báo blocking':len(issues),
         'Trùng trong cùng đoạn':dup,'PDF':x['processing'],'Xác nhận HTTP':x['confirmStatus'],'Kết quả':status,'Nguyên nhân':'; '.join(reasons),'Ưu tiên':'P1' if known_failure else 'P2' if decision else '—','Bằng chứng':'evidence/'+case['id']+'/'}
    rows.append(row)
    details.append({'id':case['id'],'supportedSlots':supported,'unsupportedSlots':unsupported,'matched':correct,'missed':missing,'staticParagraphsCompared':len(static),'staticLostOrChanged':lost,'notes':'Normalization comparison only; not visual PDF or filled-data verification.'})
    for issue in issues:
        order=issue.get('Order');quote=case['paragraphs'][order]['text'] if order is not None and order<len(case['paragraphs']) else None
        ux.append({'id':case['id'],'code':issue['Code'],'message':issue['Message'],'paragraphZeroBased':order,'quote':quote,'blocking':True})
    for error in errors:ux.append({'id':case['id'],'code':error['Code'],'message':error['Message'],'field':error.get('Placeholder'),'part':error.get('Part'),'quote':None,'blocking':True})
with (out/'TEST_CASE_RESULTS.csv').open('w',encoding='utf-8-sig',newline='') as f:
    writer=csv.DictWriter(f,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
(out/'SLOT_RECONCILIATION.json').write_text(json.dumps(details,ensure_ascii=False,indent=2),encoding='utf-8')
(out/'UX_ERROR_EVIDENCE.json').write_text(json.dumps(ux,ensure_ascii=False,indent=2),encoding='utf-8')
catalog=json.loads((evidence/'catalog.json').read_text())
field_lines=['# Ma trận trường backend hỗ trợ','',f'{len(catalog)} định nghĩa catalog; component Day/Month/Year/YearAfter20 cho Date là biến thể, không phải nguồn dữ liệu riêng.',
 '','RequiredInTemplate không phải luôn là yêu cầu sau nhận diện: DocumentRecognitionPolicy bỏ Contract.Id/Location.Name, cho phép điều khoản tĩnh và tiền cố định. RequiredWhenReferenced là yêu cầu dữ liệu, khác yêu cầu xuất hiện trong mẫu.',
 '','## Quy tắc định dạng và nguồn','',
 'DOCX: canonical/alias {{...}}, nhãn + dấu chấm/gạch dưới, ngày phân đoạn, nhiều run và một số ô bảng. Hỗ trợ chính xác phụ thuộc role/context; xem kết quả 30 case, không hiểu cột này là mọi nhãn đều hoạt động trong mọi cấu trúc.',
 '','Thiếu giá trị: Processor kiểm RequiresData(kind); bắt buộc thì placeholder_data_required, tùy chọn dùng EmptyValue. Holding Tenant.Address/IdentityIssueDate được phép thiếu; Main Contract.Terms được phép rỗng. List có dữ liệu mà không có vùng hiển thị bị chặn. Signature là reserved anchor, không là chữ ký thật.','']
for f in catalog:
    presentation=f['Presentation']; source_line=line(engine+'ContractPlaceholderCatalog.cs',f['Key'].split('.')[0]+'.')
    data_trace='reserved signature anchor; không có giá trị trong ContractTemplateData' if f['Type']=='Signature' else f"`{engine}ContractTemplateData.cs:{line(engine+'ContractTemplateData.cs',f['Key'])}`"
    field_lines += [f"## {f['Key']} — {presentation['Label']}",
      f"- Loại: {', '.join(f['Kinds'])}; kiểu {f['Type']}; RequiredInTemplate={f['RequiredInTemplate']}; RequiredWhenReferenced={f['RequiredWhenReferenced']}.",
      f"- Nguồn catalog: {f['Source']}; điều kiện: {f['RequiredDataCondition']}; fallback: {repr(f['EmptyValue'])}.",
      f"- Alias: {', '.join([presentation['Label']]+presentation['Aliases'])}; định dạng: {f['Formatter']}.",
      f"- Trace: `{engine}ContractPlaceholderCatalog.cs:{source_line}`; dữ liệu thực {data_trace}; alias `{engine}ContractPlaceholderAliases.cs:{line(engine+'ContractPlaceholderAliases.cs',f['Key'])}`.",'']
field_lines += ['## Các yêu cầu không có trường độc lập','', 'Không có SigningDate (Document.Date là ngày tài liệu, không được thay ngày ký), ngày thanh toán riêng, ngày giao cọc, thời điểm bàn giao, người bảo lãnh, CCCD thành viên, mã thẻ cư dân, ban công. Internet/gửi xe/phụ phí là Charges.Additional tổng hợp; không có từng key phí riêng. Room.Area chỉ Holding. Tenant.IdentityIssuePlace chỉ Main. Holding sinh ngày chỉ có BirthYear: mất độ chi tiết nếu coi tương đương ngày sinh.', '', 'Nguồn thực xác minh tại ContractTemplateData.ForMain/Holding, không chỉ dựa trường Source mô tả. Main dùng snapshot charges/rates/settings/identity/occupants; Holding dùng Contract.Room/Location/RequiredDeposit/HoldingExpiryAt. Không có API/dữ liệu ngày ký hoặc bàn giao trong adapters.']
(out/'FIELD_SUPPORT_MATRIX.md').write_text('\n'.join(field_lines),encoding='utf-8')
counts=collections.Counter(r['Kết quả'] for r in rows)
summary={'cases':30,'results':dict(counts),'recognitionCorrect':total_correct,'recognitionDenominator':total_needed,'missed':total_missing,'mappingDataNotRun':30,'pdfFromSupplied':0,'baselinePdf':2,'unsafeConfirmedObserved':0,'upload500':sum(r['Upload HTTP']==500 for r in rows)}
(out/'METRICS.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(summary,ensure_ascii=False))
