"""Inventory original synthetic fixtures and freeze semantic expectations BEFORE engine execution."""
import argparse, hashlib, json, pathlib, re, shutil, zipfile
import xml.etree.ElementTree as ET

parser = argparse.ArgumentParser()
parser.add_argument('source')
args = parser.parse_args()
root = pathlib.Path(__file__).resolve().parents[1]
out = root / 'docs/contract-template-hardening/phase-1'
fixtures = root / 'tests/fixtures/contract-template-phase1/originals'
out.mkdir(parents=True, exist_ok=True)
fixtures.mkdir(parents=True, exist_ok=True)
w = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
manifest = []
for source in sorted(pathlib.Path(args.source).glob('*.docx')):
    n = int(source.name[:2]); kind = 'Holding' if n in (2, 8) else 'Main'
    target = fixtures / source.name
    if target.exists() and target.read_bytes() != source.read_bytes():
        raise RuntimeError('Refusing to overwrite changed original: ' + source.name)
    shutil.copyfile(source, target)
    paragraphs = []; slots = []
    try:
        with zipfile.ZipFile(source) as z:
            xml = ET.fromstring(z.read('word/document.xml'))
            for i, p in enumerate(xml.iter(w+'p')):
                text = ''.join(t.text or '' for t in p.iter(w+'t'))
                paragraphs.append({'index': i, 'text': text, 'runs': len(list(p.iter(w+'r'))), 'tabs': len(list(p.iter(w+'tab')))})
        role = None
        for p in paragraphs:
            t = p['text']; low = t.lower(); keys = []
            if any(x in low for x in ('bên cho thuê (','chủ nhà')) and ':' not in t: role = 'Owner'
            if any(x in low for x in ('bên thuê (','khách thuê')) and ':' not in t: role = 'Tenant'
            if low.startswith(('điều ', 'thành viên', 'người bảo lãnh')): role = None
            # Explicit oracle authored from the supplied text, not the recognition implementation.
            if ':' in t or '\t' in t:
                if role:
                    for labels,key in [(['họ và tên','họ tên','ông/bà'],'FullName'),(['ngày sinh','sinh ngày'],'DateOfBirth'),(['cccd','cmnd','số định danh'],'CitizenNumber'),(['ngày cấp','cấp ngày'],'IdentityIssueDate'),(['nơi cấp',' tại:'],'IdentityIssuePlace'),(['thường trú','hktt'],'Address'),(['điện thoại'],'Phone')]:
                        if any(x in low for x in labels): keys.append(role+'.'+key)
                for labels,key in [(['số hợp đồng'],'Contract.Id'),(['ngày lập'],'Document.Date'),(['địa chỉ phòng thuê','địa chỉ nhà thuê'],'Location.Address'),(['số phòng','số căn hộ'],'Room.Number'),(['tên cơ sở'],'Location.Name'),(['ngày bắt đầu thuê','từ ngày'],'Contract.StartDate'),(['ngày kết thúc thuê','đến ngày'],'Contract.EndDate'),(['giá thuê'],'Contract.MonthlyRent'),(['tiền đặt cọc'],'Contract.SecurityDeposit'),(['tiền giữ chỗ'],'Holding.DepositAmount'),(['hạn giữ chỗ'],'Holding.ExpiresAt'),(['tiền điện'],'Utilities.ElectricityRate'),(['tiền nước'],'Utilities.WaterRate')]:
                    if any(x in low for x in labels) and re.search(r'[.…_]{2,}|\t',t): keys.append(key)
                if 'ngày bắt đầu giữ chỗ' in low: keys.append('Contract.StartDate')
                unsupported = ['ngày thanh toán','ngày giao cọc','thời điểm bàn giao','mã thẻ cư dân','diện tích ban công','họ tên thành viên','cccd thành viên','họ tên người bảo lãnh','cccd người bảo lãnh','internet','phí rác','gửi xe']
                for label in unsupported:
                    if label in low: slots.append({'key': 'UNSUPPORTED:'+label, 'paragraph':p['index'], 'quote':t})
            if 'đại diện bên a' in low: keys.append('Signature.Owner')
            if 'đại diện bên b' in low: keys.append('Signature.Tenant')
            for key in dict.fromkeys(keys): slots.append({'key':key,'paragraph':p['index'],'quote':t})
        valid_package = True
    except (zipfile.BadZipFile, KeyError, ET.ParseError): valid_package = False
    expectation = 'Reject safely; no preview/confirmation' if n in (21,26,27,28,29,30) else 'Recognize supported labelled blanks correctly; preserve clauses; never invent unsupported data; confirmation requires current catalog and verified PDF'
    manifest.append({'id':f'{n:02}', 'file':source.name,'kind':kind,'sha256':hashlib.sha256(source.read_bytes()).hexdigest(),'bytes':source.stat().st_size,'validPackage':valid_package,'expectation':expectation,'businessDecision':n in (5,6,7,24),'paragraphs':paragraphs,'slots':slots})
assert len(manifest)==30
(out/'INPUT_MANIFEST.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
print('Frozen 30 original fixtures and semantic expectations; engine has not been invoked by this script.')
