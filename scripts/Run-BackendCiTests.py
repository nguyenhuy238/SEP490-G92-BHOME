"""Run the unchanged backend CI inventory in deterministic class-level shards."""
import argparse
import json
import re
import subprocess
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOLUTION = ROOT / 'src/backend/BHome.CI.slnf'
SETTINGS = ROOT / 'tests/backend/ci.runsettings'
WEIGHTS = ROOT / 'tests/backend/ci-integration-timings.json'
INTEGRATION = 'BHome.IntegrationTests'
SHARD_COUNT = 4
CLASS_NAME = re.compile(r'BHome\.IntegrationTests\.(?:[A-Za-z_][A-Za-z0-9_]*\.)*[A-Za-z_][A-Za-z0-9_]*')


def projects():
    paths = json.loads(SOLUTION.read_text(encoding='utf-8'))['solution']['projects']
    return [(SOLUTION.parent / path.replace('\\', '/')).resolve() for path in paths]


def assert_class_isolation():
    # Default xUnit collections isolate classes. Explicit collections may share
    # fixtures or serialize access: require a reviewed grouping before sharding.
    sources = (ROOT / 'tests/backend/BHome.IntegrationTests').rglob('*.cs')
    explicit = re.compile(r'\[\s*(?:global::)?(?:Xunit\.)?Collection(?:Definition)?(?:Attribute)?\s*(?:\(|\])')
    for source in sources:
        if explicit.search(source.read_text(encoding='utf-8-sig')):
            raise ValueError('Review explicit xUnit collection before sharding: ' + str(source))


def plan(discovered, weights, count=SHARD_COUNT):
    if not isinstance(discovered, list) or not discovered or count < 1:
        raise ValueError('Empty or invalid integration discovery')
    classes = Counter()
    for name in discovered:
        if not isinstance(name, str) or '.' not in name.split('(', 1)[0]:
            raise ValueError('Invalid integration discovery name')
        cls, _ = name.split('(', 1)[0].rsplit('.', 1)
        if not CLASS_NAME.fullmatch(cls):
            raise ValueError('Unsupported integration class: ' + cls)
        classes[cls] += 1
    if len(classes) < count:
        raise ValueError('Not enough integration classes for nonempty shards')
    # VSTest uses substring filters, so overlapping class prefixes must not
    # silently select the same case twice.
    ordered = sorted(classes)
    if any(b.startswith(a + '.') for a in ordered for b in ordered if a != b):
        raise ValueError('Overlapping integration class prefixes require reviewed grouping')
    if not isinstance(weights, dict) or any(
            not isinstance(v, (float, int)) or not 0 <= v < 1000000 for v in weights.values()):
        raise ValueError('Invalid integration timing weights')
    # Timing data is scheduling advice, never an allowlist. Every currently
    # discovered class is included, even if newly added or absent from the TRX.
    estimates = {cls: max(float(weights.get(cls, cases * 2.0)), 1.0)
                 for cls, cases in classes.items()}
    shards = [{'index': i + 1, 'classes': [], 'discoveredCases': 0, 'estimatedSeconds': 0.0}
              for i in range(count)]
    for cls in sorted(classes, key=lambda c: (-estimates[c], c)):
        shard = min(shards, key=lambda s: (s['estimatedSeconds'], s['index']))
        shard['classes'].append(cls)
        shard['discoveredCases'] += classes[cls]
        shard['estimatedSeconds'] += estimates[cls]
    assigned = [cls for shard in shards for cls in shard['classes']]
    if Counter(assigned) != Counter({cls: 1 for cls in classes}) or any(not s['classes'] for s in shards):
        raise ValueError('Integration partition is incomplete or overlapping')
    for shard in shards:
        shard['classes'].sort()
        shard['estimatedSeconds'] = round(shard['estimatedSeconds'], 2)
    return shards


def shard_filter(shard):
    selected = '(' + '|'.join('FullyQualifiedName~' + cls + '.' for cls in shard['classes']) + ')'
    exclusions = ET.parse(SETTINGS).findtext('./RunConfiguration/TestCaseFilter')
    if not exclusions:
        raise ValueError('Existing CI test exclusions are missing')
    # --filter overrides the runsettings filter; preserve existing opt-in QA policy.
    return selected + '&(' + exclusions + ')'


def run_test(dotnet, project, output, name, filter_text=None):
    command = [dotnet, 'test', str(project), '-c', 'Release', '--no-build',
               '--settings', str(SETTINGS), '--logger', 'trx;LogFileName=' + name + '.trx',
               '--results-directory', str(output), '-m:1']
    if filter_text:
        command.extend(['--filter', filter_text])
    return subprocess.run(command, cwd=ROOT, check=False).returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kind', choices=['unit', 'integration'])
    parser.add_argument('discovery', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--shard', type=int, choices=range(1, SHARD_COUNT + 1))
    parser.add_argument('--dotnet', default='dotnet')
    args = parser.parse_args()
    discovered = json.loads(args.discovery.read_text(encoding='utf-8'))
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    if args.kind == 'unit':
        if args.shard is not None:
            parser.error('--shard is integration only')
        units = [p for p in projects() if p.stem != INTEGRATION]
        if set(discovered) != {p.stem for p in units}:
            raise ValueError('Unit discovery must cover every CI unit assembly')
        # Collect evidence for every unit assembly even if an earlier one fails.
        results = [run_test(args.dotnet, p, output, p.stem) for p in units]
        return int(any(results))
    if args.shard is None or set(discovered) != {INTEGRATION}:
        parser.error('Integration requires its own discovery and --shard')
    assert_class_isolation()
    weights = json.loads(WEIGHTS.read_text(encoding='utf-8'))['classDurations']
    shards = plan(discovered[INTEGRATION], weights)
    (output.parent / 'shard-plan.json').write_text(json.dumps(shards, indent=2), encoding='utf-8')
    selected = shards[args.shard - 1]
    print('Integration shard', args.shard, 'classes:', len(selected['classes']),
          'discovered cases:', selected['discoveredCases'], flush=True)
    integration = [p for p in projects() if p.stem == INTEGRATION]
    if len(integration) != 1:
        raise ValueError('Expected exactly one Integration project in CI solution')
    return run_test(args.dotnet, integration[0], output, 'integration-' + str(args.shard),
                    shard_filter(selected))


if __name__ == '__main__':
    raise SystemExit(main())
