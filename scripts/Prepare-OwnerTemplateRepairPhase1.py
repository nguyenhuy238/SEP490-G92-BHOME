"""Make separate synthetic Owner samples and guidance-only correction copies.
Never changes originals, baseline resources, or contract data.
"""
import hashlib
import json
import zipfile
from pathlib import Path
import xml.etree.ElementTree as E

ROOT = Path(__file__).resolve().parents[1]
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
DEST = ROOT / 'docs/contract-template-hardening/repair-phase-1'
SAMPLES = ROOT / 'src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/OwnerSamples'
FIXTURES = ROOT / 'tests/fixtures/contract-template-phase1/originals'
DEST.mkdir(parents=True, exist_ok=True)
SAMPLES.mkdir(parents=True, exist_ok=True)

def paragraph(text):
    p=E.Element(W+'p'); r=E.SubElement(p,W+'r'); t=E.SubElement(r,W+'t'); t.text=text
    return p

def write_copy(source, destination, change):
    with zipfile.ZipFile(source) as z:
        parts={name:z.read(name) for name in z.namelist()}
    document=E.fromstring(parts['word/document.xml'])
    change(document)
    parts['word/document.xml']=E.tostring(document,encoding='utf-8',xml_declaration=True)
    destination.parent.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(destination,'w',zipfile.ZIP_DEFLATED) as z:
        for name,data in parts.items():z.writestr(name,data)

blank='................................'
for kind in ['main','holding']:
    lines=['CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM','Độc lập – Tự do – Hạnh phúc',
           'HỢP ĐỒNG THUÊ PHÒNG TRỌ' if kind=='main' else 'HỢP ĐỒNG GIỮ CHỖ PHÒNG THUÊ',
           'Mã hợp đồng: '+blank,'Ngày lập hợp đồng: '+blank]
    for party in ['BÊN CHO THUÊ (BÊN A)','BÊN THUÊ (BÊN B)']:
        lines += [party,'Họ và tên: '+blank,('Ngày sinh: ' if kind=='main' else 'Năm sinh: ')+blank,
                  'Số CCCD: '+blank,'Ngày cấp: '+blank]
        if kind=='main' or party.startswith('BÊN CHO'):lines+=['Nơi cấp: '+blank]
        lines+=['Địa chỉ thường trú: '+blank,'Số điện thoại: '+blank]
    lines+=['Điều 1. Phòng thuê và thời hạn','Tên cơ sở: '+blank,'Số phòng: '+blank,'Địa chỉ phòng thuê: '+blank,
            'Ngày bắt đầu thuê: '+blank,'Ngày kết thúc thuê: '+blank,'Điều 2. Giá và thanh toán',
            'Giá thuê: '+blank+' đồng/tháng',('Tiền đặt cọc: ' if kind=='main' else 'Tiền giữ chỗ: ')+blank+' đồng']
    if kind=='main':
        lines+=['Điều kiện thanh toán: '+blank,'Tiền điện: '+blank+' đồng/kWh','Tiền nước: '+blank+' đồng/m³',
                'Các khoản phí bổ sung: '+blank,'Danh sách người cùng ở: '+blank]
    else: lines+=['Hạn giữ chỗ: '+blank]
    lines+=['Điều 3. Trách nhiệm chung','Các bên giữ gìn tài sản và thực hiện nội quy đã thỏa thuận. Nội dung mẫu này có thể được Owner điều chỉnh trước khi sử dụng.',
            'Điều khoản hợp đồng: '+blank,'ĐẠI DIỆN BÊN CHO THUÊ','', 'ĐẠI DIỆN BÊN THUÊ','']
    def replace(document):
        body=document.find(W+'body'); section=body.find(W+'sectPr')
        for child in list(body):body.remove(child)
        for line in lines:
            p=paragraph(line)
            if line=='ĐẠI DIỆN BÊN CHO THUÊ':
                separator=E.Element(W+'p')
                properties=E.SubElement(separator,W+'pPr')
                E.SubElement(properties,W+'spacing',{W+'before':'0',W+'after':'0',W+'line':'1',W+'lineRule':'exact'})
                run=E.SubElement(separator,W+'r'); E.SubElement(run,W+'br',{W+'type':'page'});body.append(separator)
            body.append(p)
        if section is not None:body.append(section)
    write_copy(FIXTURES/'01_Main_co_so.docx',SAMPLES/(kind+'-owner.docx'),replace)

# Only add the three missing lines explicitly emitted by correction guidance.
# No alias, actor, dates, legal clauses, formatting or signatures are repaired here.
priorities={'01','03','04','09','10','11','13','14','15','16','17','22','25'}
manifest=json.loads((ROOT/'docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json').read_text(encoding='utf-8-sig'))
log=[]
for case in manifest:
    source=FIXTURES/case['file']; original_hash=hashlib.sha256(source.read_bytes()).hexdigest()
    assert original_hash==case['sha256']
    if case['id'] in priorities:
        instructions=['Điều kiện thanh toán: '+blank,'Tiền điện: ................ đồng/kWh','Tiền nước: ................ đồng/m³']
        def correct(document):
            body=document.find(W+'body'); children=list(body)
            target=next((child for child in children if ''.join(n.text or '' for n in child.iter(W+'t')).startswith('Điều 3.')),body.find(W+'sectPr'))
            index=list(body).index(target) if target is not None else len(body)
            for line in instructions:body.insert(index,paragraph(line)); index+=1
        target=DEST/'corrected'/case['file']
        write_copy(source,target,correct)
        log.append({'id':case['id'],'file':case['file'],'sourceSha256':original_hash,'addedLines':instructions,'corrected':str(target.relative_to(ROOT))})
    assert hashlib.sha256(source.read_bytes()).hexdigest()==original_hash
(DEST/'CORRECTION_ACTIONS.json').write_text(json.dumps(log,ensure_ascii=False,indent=2),encoding='utf-8')
print('Created 2 separate Owner Word samples and 13 correction copies; 30 original hashes unchanged.')
