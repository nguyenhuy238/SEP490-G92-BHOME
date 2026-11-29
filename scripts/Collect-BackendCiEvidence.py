"""Collect raw test reports and verify all independent runners discovered the same suite."""
import argparse
import json
import shutil
from collections import Counter
from pathlib import Path

INTEGRATION = 'BHome.IntegrationTests'
UNITS = {'BHome.Application.UnitTests', 'BHome.Domain.UnitTests',
         'BHome.Infrastructure.UnitTests', 'BHome.DigitalSigning.UnitTests'}


def collect(parts, output, discovery_output, count=4):
    expected = {'backend-part-unit'} | {f'backend-part-integration-{i}' for i in range(1, count + 1)}
    if {p.name for p in parts.iterdir()} != expected:
        raise ValueError('Missing or unexpected backend evidence artifact')
    output.mkdir(parents=True, exist_ok=False)
    discovery_output.mkdir(parents=True, exist_ok=False)
    discovery = None
    integration = None
    plan = None
    for name in sorted(expected):
        part = parts / name
        current = json.loads((part / 'discovery' / 'discovery.json').read_text(encoding='utf-8'))
        reports = sorted((part / 'trx').glob('*.trx'))
        if name == 'backend-part-unit':
            if set(current) != UNITS or len(reports) != len(UNITS):
                raise ValueError('Missing unit assembly evidence')
            discovery = current
        else:
            if set(current) != {INTEGRATION} or len(reports) != 1:
                raise ValueError('Missing integration shard evidence: ' + name)
            cases = Counter(current[INTEGRATION])
            current_plan = json.loads((part / 'shard-plan.json').read_text(encoding='utf-8'))
            if integration is not None and (cases != integration or current_plan != plan):
                raise ValueError('Integration shards disagree on discovery or partition')
            integration, plan = cases, current_plan
        for report in reports:
            target = output / report.name
            if target.exists():
                raise ValueError('Duplicate backend report filename: ' + report.name)
            shutil.copy2(report, target)
        for log in (part / 'discovery').glob('*.log'):
            shutil.copy2(log, discovery_output / (name + '-' + log.name))
    if discovery is None or not integration or not isinstance(plan, list) or len(plan) != count:
        raise ValueError('Missing complete backend discovery or shard plan')
    discovery[INTEGRATION] = sorted(integration.elements())
    (discovery_output / 'discovery.json').write_text(json.dumps(discovery, indent=2), encoding='utf-8')
    (discovery_output / 'shard-plan.json').write_text(json.dumps(plan, indent=2), encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('parts', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('discovery', type=Path)
    parser.add_argument('--shards', type=int, default=4)
    args = parser.parse_args()
    collect(args.parts, args.output, args.discovery, args.shards)
