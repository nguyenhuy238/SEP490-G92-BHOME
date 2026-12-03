"""Reproducibly build isolated DOCX candidates from legacy clauses and renderer substitutions.
No identity data, third-party packages, production integration, or legacy file changes.
"""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import xml.etree.ElementTree as E

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / 'src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/Templates'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
E.register_namespace('w', W)
def node(name, text=None, **attrs):
    result = E.Element('{'+W+'}'+name, {'{'+W+'}'+k:str(v) for k,v in attrs.items()})
    result.text = text
    return result
def paragraph(text):
    p = node('p'); pr = node('pPr'); pr.append(node('spacing', after=100, line=280, lineRule='auto')); p.append(pr)
    pr.append(node('keepLines'))
    heading = text.startswith(('Điều ', 'TRÁCH NHIỆM', '* Trách nhiệm', '3.1 ', '3.2 ')) or text in ['Thỏa thuận bổ sung:', 'Thành viên cùng ở:']
    if heading or text.startswith('Ngày lập hợp đồng:'): pr.append(node('keepNext'))
    title = text.startswith(('HỢP ĐỒNG', 'CỘNG H', 'Độc lập', 'Độc Lập', '---oOo---'))
    if title: pr.append(node('jc',val='center'))
    for i, line in enumerate(text.split('\n')):
        r = node('r'); rp = node('rPr'); rp.append(node('rFonts', ascii='Times New Roman', hAnsi='Times New Roman')); rp.append(node('sz', val=24))
        if heading or title: rp.append(node('b'))
        r.append(rp)
        if i: r.append(node('br'))
        t = node('t', line); t.set('{http://www.w3.org/XML/1998/namespace}space','preserve'); r.append(t); p.append(r)
    return p
def signatures(holding):
    tbl = node('tbl'); props=node('tblPr'); props.append(node('tblW', w=9000, type='dxa')); props.append(node('tblLayout', type='fixed')); tbl.append(props)
    grid=node('tblGrid'); grid.extend([node('gridCol', w=4500),node('gridCol',w=4500)]); tbl.append(grid)
    row=node('tr'); rp=node('trPr'); rp.append(node('cantSplit')); rp.append(node('trHeight',val=3000,hRule='atLeast')); row.append(rp)
    for party in (['Owner','Tenant'] if holding else ['Tenant','Owner']):
        c=node('tc'); cp=node('tcPr'); cp.append(node('tcW',w=4500,type='dxa')); c.append(cp)
        c.append(paragraph(('BÊN NHẬN TIỀN ĐẶT CỌC (BÊN A)' if party=='Owner' else 'BÊN GIAO TIỀN ĐẶT CỌC (BÊN B)') if holding else ('ĐẠI DIỆN BÊN A' if party=='Owner' else 'ĐẠI DIỆN BÊN B')))
        c.append(paragraph('{{Signature.'+party+'}}')); row.append(c)
    tbl.append(row); return tbl
def build(source, replacements, name, holding=False):
    with ZipFile(ROOT/source) as z:
        root=E.fromstring(z.read('word/document.xml'))
    ps=root.findall('.//{'+W+'}p')
    doc=node('document'); body=node('body'); doc.append(body)
    signature_index=57 if holding else 48
    for i,p in enumerate(ps):
        text=''.join(n.text or '' for n in p.iter('{'+W+'}t')).strip()
        if i==signature_index:
            body.append(signatures(holding)); continue
        if i in replacements: text=replacements[i]
        elif text and all(ch.isspace() or ch in '.…' for ch in text): text=''
        if text: body.append(paragraph(text))
        if not holding and i==3:
            body.append(paragraph('Mã hợp đồng: {{Contract.Id}}')); body.append(paragraph('{{Document.DraftNotice}}'))
        if not holding and i==27:
            body.append(paragraph('{{Charges.Additional}}')); body.append(paragraph('Thành viên cùng ở:\n{{Occupants.Names}}')); body.append(paragraph('{{Contract.Terms}}'))
        if holding and i==54:
            body.append(paragraph('Thỏa thuận bổ sung:')); body.append(paragraph('{{Contract.Terms}}'))
    sect=node('sectPr'); sect.append(node('pgSz',w=11906,h=16838)); sect.append(node('pgMar',top=1134,right=1134,bottom=1134,left=1701)); body.append(sect)
    content=b'''<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'''
    rels=b'''<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'''
    DEST.mkdir(parents=True,exist_ok=True)
    with ZipFile(DEST/name,'w',ZIP_DEFLATED) as z:
        for path,data in [('word/document.xml',E.tostring(doc,encoding='utf-8',xml_declaration=True)),('[Content_Types].xml',content),('_rels/.rels',rels)]:
            from zipfile import ZipInfo
            info=ZipInfo(path,(2026,12,1,0,0,0)); info.compress_type=ZIP_DEFLATED; z.writestr(info,data)

build(Path('docs/mau-hop-dong-thue-nha-tro-ngan-gon.docx'),{
5:'Hôm nay ngày {{Document.Date}}; tại địa chỉ: {{Location.Address}}',
9:'Ông/bà: {{Owner.FullName}}. Sinh ngày: {{Owner.DateOfBirth}}',10:'Nơi đăng ký HK thường trú: {{Owner.Address}}',
11:'CCCD số: {{Owner.CitizenNumber}}; cấp ngày {{Owner.IdentityIssueDate}} tại: {{Owner.IdentityIssuePlace}}',12:'Số điện thoại: {{Owner.Phone}}',
14:'Ông/bà: {{Tenant.FullName}}. Sinh ngày: {{Tenant.DateOfBirth}}',15:'Nơi đăng ký HK thường trú: {{Tenant.Address}}',
16:'CCCD số: {{Tenant.CitizenNumber}}; cấp ngày {{Tenant.IdentityIssueDate}}. Nơi cấp: {{Tenant.IdentityIssuePlace}}',17:'Số điện thoại: {{Tenant.Phone}}',
19:'Bên A đồng ý cho bên B thuê 01 phòng {{Room.Number}}, cơ sở {{Location.Name}}, tại địa chỉ: {{Location.Address}}',
21:'Giá thuê: {{Contract.MonthlyRent}} đ/tháng',22:'Hình thức thanh toán: {{Contract.PaymentTerms}}',
24:'Tiền điện: {{Utilities.ElectricityRate}} đ/kWh tính theo chỉ số công tơ, thanh toán vào cuối các tháng.',
25:'Tiền nước: {{Utilities.WaterRate}} đ/m³ theo chỉ số đồng hồ, thanh toán vào đầu các tháng.',
26:'Tiền đặt cọc: {{Contract.SecurityDeposit}} đ.',27:'Hợp đồng có giá trị kể từ ngày {{Contract.StartDate}} đến ngày {{Contract.EndDate}}.'
},'main-standard-v1.docx')
build(Path('src/backend/BHome.Api/Integrations/Contracts/Templates/holding-deposit-v1.docx'),{
7:'Mã hợp đồng: {{Contract.Id}}',8:'Hợp đồng lập ngày {{Document.Date}} tại địa chỉ: {{Location.Address}}.',
12:'Ông/bà: {{Owner.FullName}}. Năm sinh: {{Owner.BirthYear}}.',13:'CCCD số: {{Owner.CitizenNumber}}. Ngày cấp: {{Owner.IdentityIssueDate}}. Nơi cấp: {{Owner.IdentityIssuePlace}}.',
14:'Địa chỉ thường trú: {{Owner.Address}}.',15:'',16:'Điện thoại: {{Owner.Phone}}.',
21:'Ông/bà: {{Tenant.FullName}}. Năm sinh: {{Tenant.BirthYear}}.',22:'CCCD số: {{Tenant.CitizenNumber}}. Ngày cấp: {{Tenant.IdentityIssueDate}}.',
23:'Địa chỉ thường trú: {{Tenant.Address}}.',24:'',25:'Điện thoại: {{Tenant.Phone}}.',
31:'Bên A đồng ý cho Bên B thuê phòng {{Room.Number}}, cơ sở {{Location.Name}}, tại địa chỉ: {{Location.Address}}.',32:'',33:'Diện tích cho thuê: {{Room.Area}} m².',
34:'Giá cho thuê / tháng: {{Contract.MonthlyRent}} đồng.',35:'Thời hạn thuê dự kiến từ ngày {{Contract.StartDate}} đến ngày {{Contract.EndDate}}.',
38:'2.1 Bên B có nghĩa vụ thanh toán tiền giữ chỗ là {{Holding.DepositAmount}} đồng. Khoản tiền giữ chỗ chỉ được ghi nhận đã thanh toán sau khi giao dịch được xác minh. Khi hai bên giao kết hợp đồng thuê chính thức, khoản tiền giữ chỗ đã được xác minh được cấn trừ vào tiền đặt cọc của hợp đồng thuê chính thức.',
39:'2.2 Hai bên thực hiện việc giao kết hợp đồng thuê phòng trọ/nhà trọ trong thời hạn giữ chỗ.',40:'Hạn giữ chỗ: {{Holding.ExpiresAt}} (giờ Việt Nam).',55:'Ngày lập hợp đồng: {{Document.Date}}.'
},'holding-standard-v1.docx',True)
