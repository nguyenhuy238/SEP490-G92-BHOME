"""Build Phase 1 documentation from executed guidance and API evidence only."""
import csv
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'docs/contract-template-hardening/repair-phase-1'
read=lambda p:json.loads(p.read_text(encoding='utf-8-sig'))
standards={kind:read(OUT/(kind+'-tested-standard.json')) for kind in ['Main','Holding']}
manifest=read(ROOT/'docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json')
actions={x['id']:x for x in read(OUT/'CORRECTION_ACTIONS.json')}
evidence=OUT/'evidence'
lines=['# Tiêu chuẩn mẫu hợp đồng BHOME — Repair Phase 1','','Quyết định Owner 06/12/2026: BHOME hỗ trợ một tập định dạng rõ ràng; Owner chỉnh trực tiếp Word và tải version mới. Không AI/OCR, không mapping và không yêu cầu nhập mã trường hoặc placeholder kỹ thuật.','',
       '## Quy tắc chung','','File DOCX phải có văn bản chỉnh sửa được, tối đa 5 MB. Không scan, file đổi đuôi, ZIP/XML hỏng, macro, liên kết ngoài hoặc đối tượng nhúng không an toàn. Không hỗ trợ mọi mẫu Internet. Chữ ký cần vai trò rõ ràng và vùng trống riêng; bố cục khác mẫu chuẩn được phép nếu qua kiểm tra. Giữ nguyên điều khoản riêng; chỉ chỉnh các mục được hệ thống chỉ ra.','',
       'Ba khái niệm độc lập: cần dữ liệu backend để tạo hợp đồng; cần xuất hiện trên Word; cần có dữ liệu nếu mẫu tham chiếu. Mẫu đã Confirmed chưa bảo đảm mọi hợp đồng cụ thể đều đủ dữ liệu để ký.','',
       '## Ngoại lệ giữ nguyên','','Mã hợp đồng và tên cơ sở không bắt vùng riêng theo recognition policy 2. Giá/cọc có thể là số cố định theo pattern được hỗ trợ, nhưng renderer đối chiếu backend. Điều kiện thanh toán có nhãn cố định và điều khoản tĩnh có heading được hỗ trợ có thể thay vùng động. Số phòng cố định duy nhất phải khớp phòng thực tế. Không hạ ERROR hoặc bỏ field required.','']
for kind,d in standards.items():
    lines += ['## '+('Hợp đồng chính thức (Main)' if kind=='Main' else 'Hợp đồng giữ chỗ (Holding)'),'',f"Catalog hỗ trợ {len(d['Fields'])} mục cho loại này; {sum(f['RequiredInDocument'] for f in d['Fields'])} mục cần được đáp ứng trong trường hợp không có ngoại lệ tĩnh. Count checklist tính theo policy, không hardcode.",'']
    for group in dict.fromkeys(f['Group'] for f in d['Fields']):
        required=[f['Name'] for f in d['Fields'] if f['Group']==group and f['RequiredInDocument']]
        if required:lines += ['- '+group+': '+', '.join(required)+'.']
    lines += ['','Tùy chọn và có điều kiện:']
    for f in d['Fields']:
        if not f['RequiredInDocument']:
            condition='; phải có dữ liệu khi mẫu tham chiếu' if f['RequiredWhenReferenced'] else ''
            if f['DisplayWhenNonempty']:condition+='; có danh sách thực tế không rỗng thì phải có vùng hiển thị'
            lines+=['- '+f['Name']+condition+'.']
    if kind=='Holding':lines+=['','Holding dùng **năm sinh**, không suy ngày sinh đầy đủ thành năm sinh bằng cách đổi nhãn sai nghĩa. Ngày cấp và địa chỉ Tenant vẫn phải có vị trí trên mẫu theo catalog, nhưng dữ liệu có thể thiếu theo policy Holding và renderer ghi Chưa cung cấp. Hạn giữ chỗ khác thời hạn thuê; trước khi backend chốt expiry, bản xuất có thể bị chặn. Tiền giữ chỗ không phải tiền cọc thuê.']
    lines+=['']
(OUT/'BHOME_CONTRACT_TEMPLATE_STANDARD.md').write_text('\n'.join(lines),encoding='utf-8')
lines=['# Owner chỉnh mẫu Word như thế nào?','','1. Tải mẫu Word BHOME theo đúng loại hợp đồng hoặc dùng file Word văn bản đang có.','2. Tải lên và đọc checklist. Mỗi lỗi có tên mục, lý do, vị trí/trích dẫn khi có, cách sửa và ví dụ có thể sao chép.','3. Chỉnh file Word trên máy: thêm nhãn và dấu chấm, tách dòng hoặc khai báo vai trò theo hướng dẫn. Không đổi ý nghĩa trường để vượt kiểm tra.','4. Tải **phiên bản mới** trong cùng mẫu. BHOME giữ file gốc/version trước.','5. Khi không còn lỗi chặn, xem PDF, đối chiếu từng trang và vùng ký rồi xác nhận. Dữ liệu PDF thư viện là minh họa; bản hợp đồng cụ thể còn phải qua kiểm tra backend.','',
       '## Vai trò và chữ ký','','Đầu hợp đồng ghi BÊN CHO THUÊ (BÊN A) và BÊN THUÊ (BÊN B), mỗi bên có khối thông tin riêng. Cuối hợp đồng dùng ĐẠI DIỆN BÊN CHO THUÊ và ĐẠI DIỆN BÊN THUÊ, chừa khoảng trống riêng. Không chỉ ghi A/B nếu chưa khai báo bên nào là người thuê.','',
       '## Tiền nước','','Ví dụ đồng/m³ dưới đây đã được kiểm thử với phương thức theo đồng hồ. Không sao chép đơn vị này cho cơ sở tính theo người hoặc theo phòng. Khi bản xuất báo không khớp đơn vị, dùng mẫu phù hợp policy cơ sở; không tự quy đổi lượng hoặc đơn giá.','',
       '## Diện tích và những thông tin chưa hỗ trợ','','Diện tích không bắt có trong mẫu. Main chưa có diện tích trong snapshot nên có thể ghi Chưa cung cấp; template Confirm không phải phê duyệt nội dung này cho mọi bản chính thức. Ngày giao cọc/thực trả, bàn giao, guarantor và dữ liệu khác không được đổi nhãn sang ngày đến hạn, ngày lập hoặc người thuê. Nếu không có nguồn tương thích, cần điều chỉnh yêu cầu tự điền hoặc dùng mẫu trong phạm vi BHOME; hệ thống không tự xóa điều khoản.','']
for kind,d in standards.items():
    lines+=['## '+('Mẫu thuê chính thức' if kind=='Main' else 'Mẫu giữ chỗ'),'',d['Introduction'],'']
    for f in d['Fields']:
        lines += ['### '+f['Name'],'',('Bắt buộc đáp ứng theo tiêu chuẩn, có ngoại lệ tĩnh nếu được hỗ trợ.' if f['RequiredInDocument'] else 'Không bắt buộc xuất hiện trong mẫu.')+(' Khi tham chiếu phải có dữ liệu backend.' if f['RequiredWhenReferenced'] else ''),
                  '', 'Cách trình bày được kiểm thử: nhãn rõ + dấu chấm để trống; thông tin cá nhân phải ở đúng khối vai trò.', '', 'Ví dụ:', '', '```text',f['Example'],'```','',
                  'Không được hỗ trợ: '+f['UnsupportedExample']+'.','', 'Cách sửa: '+f['Instruction'],'']
        if f['DisplayWhenNonempty']:lines += ['Nếu danh sách thực tế không rỗng, mẫu phải có chỗ hiển thị; BHOME chặn việc làm mất thông tin.','']
lines+=['## Giới hạn đã biết','','Các ví dụ trường đã qua recognizer, validator và bộ điền DOCX thực tế. Hai mẫu Word Main/Holding phải có evidence PDF proof/Confirm trước khi coi là mẫu tải xuống đã được công bố. Không quảng bá mọi khoảng trắng, mọi bảng ghép, mọi heading pháp lý hoặc mọi câu số tiền cố định là đều được hỗ trợ. Tab kèm đơn vị không nhận diện được: dùng dấu chấm theo ví dụ, không đổi số tiền.','']
(OUT/'OWNER_TEMPLATE_GUIDE.md').write_text('\n'.join(lines),encoding='utf-8')

matrix=[
 ('A','MissingRequired','Thiếu thông tin bắt buộc','Upload','Thêm mục có nhãn và dấu chấm theo ví dụ đã kiểm thử','Không tạo quote/vị trí khi mục hoàn toàn không có'),
 ('B','Unrecognized','Có thông tin nhưng không nhận diện an toàn','Upload','Tách mục, làm rõ vai trò và dùng dấu chấm theo ví dụ','Giữ trích dẫn/vị trí thật; không coi detected là validated'),
 ('C','UnsupportedSource','Không có nguồn dữ liệu tương thích','Upload/Binding','Điều chỉnh yêu cầu tự điền hoặc chọn mẫu tương thích','Không đổi nhãn sang trường khác nghĩa; không tự xóa điều khoản'),
 ('D','RoleOrSignature','Không xác định vai trò/vùng ký','Upload/Preview','Khai báo A/B rõ và dùng heading ký theo vai trò','Không mặc định Bên A luôn là Owner'),
 ('E','UnitMismatch','Không khớp đơn vị nước','Binding/Preview','Chọn mẫu khớp phương thức backend của cơ sở','Preview thư viện minh họa không thay kiểm tra Room thực tế'),
 ('F','FixedDataConflict','Nội dung cố định khác backend','Binding','Đối chiếu thỏa thuận, sửa bản Word hoặc chọn mẫu tương thích','Không ghi đè số tiền/ngày cố định'),
 ('G','UnsupportedFile','File rỗng/giả/scan/hỏng/không an toàn','Upload','Dùng DOCX văn bản hoặc tải mẫu BHOME','Không hướng dẫn thêm 24 field vào ZIP hỏng'),
 ('G-scope','UnsupportedScope','Loại tài sản/vai trò ngoài phạm vi','Upload/Scope review','Dùng mẫu thuê phòng hoặc chốt scope riêng','Không có classifier tổng quát tự phê duyệt scope trong Phase 1'),
 ('Optional','OptionalData','Thông tin tùy chọn thiếu dữ liệu','Binding','Đọc cảnh báo và đối chiếu bản xem trước','Warning không được dùng để bypass required'),
 ('Data','RequiredData','Vùng đã tham chiếu thiếu dữ liệu thực tế','Binding','Bổ sung dữ liệu đúng hoặc chọn mẫu tương thích','Không lấy ngày ký/kích hoạt thay ngày đến hạn'),
]
with (OUT/'TEMPLATE_ERROR_GUIDANCE_MATRIX.csv').open('w',encoding='utf-8-sig',newline='') as f:
 w=csv.writer(f);w.writerow(['Group','Type','Reason','Gate','Correction','Safety']);w.writerows(matrix)

rows=[]
for case in manifest:
 id=case['id']; source=ROOT/'tests/fixtures/contract-template-phase1/originals'/case['file']
 assert hashlib.sha256(source.read_bytes()).hexdigest()==case['sha256']
 before=read(evidence/id/'execution.json'); check=read(evidence/id/'checklist.json')
 after_path=evidence/('COR-'+id)/'execution.json'
 after=read(after_path) if after_path.exists() else None
 guided=True
 if id in actions:
  actual=[f['Guidance']['Example'] for f in check['Fields'] if f['Issues'] and f['Guidance']['Type']=='MissingRequired']
  guided=all(line in actual for line in actions[id]['addedLines'])
 passed=bool(after and after['previewStatus']==200 and after['confirmStatus']==200 and after['processing']=='PDF_RENDERED')
 state='PASS' if passed and guided else 'GUIDANCE INCOMPLETE' if after and not guided else 'GUIDANCE/ENGINE MISMATCH' if after else 'NOT CORRECTED — SAFE REJECTION' if id in ['26','27','28','29'] else 'BLOCKED — SOURCE/SCOPE/ACTOR OR PHASE 2'
 version=json.loads(after['confirmBody']).get('versionNumber') if passed else None
 rows.append({'FileName':case['file'],'OriginalSha256':case['sha256'],'OriginalErrorFields':check['ErrorCount'], 'OriginalPreview':before['previewStatus'],'OriginalConfirm':before['confirmStatus'],
 'OwnerCorrectableInPrioritySet':id in actions,'OnlyPublishedGuidanceApplied':guided if after else 'NOT RUN', 'CorrectedPreview':after['previewStatus'] if after else 'NOT RUN',
 'CorrectedConfirm':after['confirmStatus'] if after else 'NOT RUN','CorrectedVersion':version or 'NOT RUN','StaticTextPreserved':'ASSERTED IN API COLLECTOR' if after else 'ORIGINAL UNCHANGED', 'OriginalHashPreserved':True,'FinalStatus':state})
with (OUT/'OWNER_CORRECTION_TEST_RESULTS.csv').open('w',encoding='utf-8-sig',newline='') as f:
 w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
summary={'originals':30,'originalsUsable':sum(r['OriginalConfirm']==200 for r in rows),'priority':13,'correctedPassed':sum(r['FinalStatus']=='PASS' for r in rows),
 'guidanceIncomplete':sum(r['FinalStatus']=='GUIDANCE INCOMPLETE' for r in rows),'guidanceEngineMismatch':sum(r['FinalStatus']=='GUIDANCE/ENGINE MISMATCH' for r in rows),
 'correctedVersion2Confirmed':sum(r['CorrectedVersion']==2 for r in rows),'originalHashesPreserved':30}
for kind in ['MAIN','HOLDING']:
 x=read(evidence/('OWNER-'+kind)/'execution.json');summary['owner'+kind]={'preview':x['previewStatus'],'confirm':x['confirmStatus'],'pdf':x['processing']}
(OUT/'RESULT_SUMMARY.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(summary,ensure_ascii=False))
