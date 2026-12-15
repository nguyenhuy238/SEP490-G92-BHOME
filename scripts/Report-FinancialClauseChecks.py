from pathlib import Path
import hashlib,json,subprocess,xml.etree.ElementTree as E
root=Path(__file__).resolve().parents[1]
out=root/'docs/contract-template-hardening/conditional-financial-clause'
paths=['src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/'+p for p in ['ContractPlaceholderCatalog.cs','DocumentRecognitionPolicy.cs','DocxTemplateValidator.cs','DocxPlaceholderProcessor.cs']]
paths+=['src/backend/BHome.Api/Services/Contracts/ContractDocumentSnapshot.cs']
rows=[{'path':p,'unchangedFromHead':subprocess.check_output(['git','show','HEAD:'+p],cwd=root)==(root/p).read_bytes(),'sha256':hashlib.sha256((root/p).read_bytes()).hexdigest()} for p in paths]
assert all(x['unchangedFromHead'] for x in rows)
manifest=json.loads((root/'docs/contract-template-hardening/phase-1/INPUT_MANIFEST.json').read_text('utf-8-sig'))
external=[]
for x in manifest:
 fixture=root/'tests/fixtures/contract-template-phase1/originals'/x['file'];assert hashlib.sha256(fixture.read_bytes()).hexdigest()==x['sha256']
 p=Path('C:/FPT/BHOME_Phase1_30_mau')/x['file']
 if p.exists():external.append({'file':x['file'],'currentSha256':hashlib.sha256(p.read_bytes()).hexdigest(),'historicalSha256':x['sha256'],'matchesHistorical':hashlib.sha256(p.read_bytes()).hexdigest()==x['sha256']})
(out/'REQUIREMENTS_INTEGRITY.json').write_text(json.dumps({'files':rows,'historicalFixturesPreserved':30,'externalFiles':external,'newRequiredPlaceholder':False,'newDatabaseColumn':False,'hashAlgorithmChanged':False},indent=2),encoding='utf-8')
ns={'t':'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'};tests={}
for project,name in [('BHome.Infrastructure.UnitTests','financial-clause-all-unit.trx'),('BHome.IntegrationTests','financial-clause-final.trx'),('BHome.IntegrationTests','financial-clause-external-corpus.trx')]:
 tests[name]=E.parse(root/'tests/backend'/project/'TestResults'/name).find('.//t:Counters',ns).attrib
(out/'EXECUTED_TEST_COUNTS.json').write_text(json.dumps(tests,indent=2),encoding='utf-8')
print(json.dumps({'tests':tests,'historicalFixtures':30,'externalMatchesHistorical':sum(x['matchesHistorical'] for x in external)},indent=2))
