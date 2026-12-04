import importlib.util
import json
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


runner = load('backend_shards', 'Run-BackendCiTests.py')
collector = load('backend_evidence', 'Collect-BackendCiEvidence.py')
discovery = load('backend_discovery', 'Capture-BackendDiscovery.py')
planner = load('backend_shard_planner', 'Plan-IntegrationShards.py')
from backend_ci_collections import REVIEWED_FILE


class BackendCiShardTests(unittest.TestCase):
    def setUp(self):
        self.names = [
            'BHome.IntegrationTests.A.One',
            'BHome.IntegrationTests.A.Two(value: 1)',
            'BHome.IntegrationTests.B.One',
            'BHome.IntegrationTests.C.One',
            'BHome.IntegrationTests.D.One',
            'BHome.IntegrationTests.NewClass.One',
        ]
        self.weights = {'BHome.IntegrationTests.A': 100, 'BHome.IntegrationTests.B': 40,
                        'BHome.IntegrationTests.C': 20, 'BHome.IntegrationTests.D': 1}

    def test_partition_covers_every_class_once_including_new_classes(self):
        shards = runner.plan(self.names, self.weights)
        self.assertEqual(shards, runner.plan(list(reversed(self.names)), self.weights))
        classes = [c for shard in shards for c in shard['classes']]
        self.assertEqual(Counter(classes), Counter({
            name.split('(', 1)[0].rsplit('.', 1)[0]: 1 for name in self.names}))
        self.assertEqual(sum(s['discoveredCases'] for s in shards), len(self.names))
        self.assertEqual(len(shards), 4)
        self.assertTrue(all(s['classes'] for s in shards))
        self.assertIn('BHome.IntegrationTests.NewClass', classes)
        exclusions = ET.parse(runner.SETTINGS).findtext('./RunConfiguration/TestCaseFilter')
        for shard in shards:
            self.assertTrue(runner.shard_filter(shard).endswith('&(' + exclusions + ')'))
        for name in self.names:
            method = name.split('(', 1)[0]
            self.assertEqual(sum(any(method.startswith(c + '.') for c in s['classes'])
                                 for s in shards), 1)

    def test_invalid_discovery_and_weights_fail_closed(self):
        for names in ([], ['BHome.IntegrationTests.Bad|Filter.One'] * 4,
                      self.names + ['BHome.IntegrationTests.A.Inner.Test']):
            with self.subTest(names=names), self.assertRaises(ValueError):
                runner.plan(names, self.weights)
        with self.assertRaises(ValueError):
            runner.plan(self.names, {'BHome.IntegrationTests.A': -1})

    def test_only_reviewed_single_class_collection_is_allowed_by_both_scripts(self):
        original = (ROOT / REVIEWED_FILE).read_text(encoding='utf-8-sig')
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / REVIEWED_FILE
            source.parent.mkdir(parents=True)
            baseline = root / 'baseline.trx'
            baseline.write_text('''<TestRun><TestDefinitions>
                <UnitTest><Execution id="1"/><TestMethod className="BHome.IntegrationTests.Ocr.MeterTrainingPpCandidateTests"/></UnitTest>
                <UnitTest><Execution id="2"/><TestMethod className="BHome.IntegrationTests.Other"/></UnitTest>
                </TestDefinitions><Results>
                <UnitTestResult executionId="1" testId="1" outcome="Passed" duration="00:00:01"/>
                <UnitTestResult executionId="2" testId="2" outcome="Passed" duration="00:00:01"/>
                </Results></TestRun>''', encoding='utf-8')
            source.write_text(original, encoding='utf-8')
            with patch.object(runner, 'ROOT', root), patch.object(planner, 'ROOT', root):
                self.assertEqual(runner.assert_class_isolation(), [REVIEWED_FILE])
                self.assertEqual(planner.plan(baseline)['explicitCollections'], [REVIEWED_FILE])
                for changed in (
                        original.replace('DisableParallelization = true', 'DisableParallelization = false'),
                        original.replace('IsolatedPpCandidateCollection { }', 'IsolatedPpCandidateCollection : ICollectionFixture<object> { }'),
                        original.replace('class MeterTrainingPpCandidateTests', 'class OtherTests'),
                        original + '\n[Collection("Isolated PP candidate")] public class ExtraTests {}'):
                    with self.subTest(changed=changed[-100:]):
                        source.write_text(changed, encoding='utf-8')
                        with self.assertRaisesRegex(ValueError, 'Review explicit xUnit collection'):
                            runner.assert_class_isolation()
                        with self.assertRaisesRegex(ValueError, 'Review explicit xUnit collection'):
                            planner.plan(baseline)
                source.write_text(original, encoding='utf-8')
                for declaration in ('[Collection("Isolated PP candidate")]',
                                    '[global::Xunit.CollectionAttribute("Other")]',
                                    '[Fact, Xunit.Collection("Other")]'):
                    with self.subTest(declaration=declaration):
                        (source.parent / 'OtherTests.cs').write_text(declaration + ' class ExtraTests {}', encoding='utf-8')
                        with self.assertRaisesRegex(ValueError, 'Review explicit xUnit collection'):
                            runner.assert_class_isolation()
                        with self.assertRaisesRegex(ValueError, 'Review explicit xUnit collection'):
                            planner.plan(baseline)

    def test_runner_uses_existing_settings_and_propagates_failure(self):
        with patch.object(runner.subprocess, 'run') as run:
            run.return_value.returncode = 7
            shard = runner.plan(self.names, self.weights)[0]
            expression = runner.shard_filter(shard)
            self.assertEqual(runner.run_test('dotnet', Path('suite.csproj'), Path('results'),
                                             'integration-1', expression), 7)
            args = run.call_args.args[0]
            self.assertIn('--no-build', args)
            self.assertEqual(args[args.index('--settings') + 1], str(runner.SETTINGS))
            self.assertEqual(args[args.index('--filter') + 1], expression)

    def test_discovery_kind_uses_all_and_only_expected_projects(self):
        for kind, expected in [('unit', collector.UNITS), ('integration', {collector.INTEGRATION})]:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                def list_tests(command, **kwargs):
                    project = Path(command[2]).stem
                    return type('Result', (), {
                        'stdout': 'The following Tests are available:\n    ' + project + '.A.One\n'
                    })()
                with patch.object(discovery.subprocess, 'run', side_effect=list_tests):
                    output = Path(directory) / 'discovery'
                    discovery.capture(output, 'dotnet', kind)
                self.assertEqual(set(json.loads((output / 'discovery.json').read_text())), expected)

    def parts(self, root):
        parts = root / 'parts'
        shards = runner.plan(self.names, self.weights)
        for index in range(5):
            part = parts / ('backend-part-unit' if index == 0 else f'backend-part-integration-{index}')
            (part / 'discovery').mkdir(parents=True)
            (part / 'trx').mkdir()
            if index == 0:
                tests = {project: [project + '.A.One'] for project in collector.UNITS}
                for project in tests:
                    (part / 'trx' / (project + '.trx')).write_text('<TestRun/>')
            else:
                tests = {collector.INTEGRATION: list(reversed(self.names)) if index % 2 else self.names}
                (part / 'trx' / f'integration-{index}.trx').write_text('<TestRun/>')
                (part / 'shard-plan.json').write_text(json.dumps(shards))
            (part / 'discovery' / 'discovery.json').write_text(json.dumps(tests))
        return parts

    def test_collect_requires_all_eight_raw_reports_and_combines_discovery(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            parts = self.parts(root)
            collector.collect(parts, root / 'trx', root / 'discovery')
            self.assertEqual(len(list((root / 'trx').glob('*.trx'))), 8)
            tests = json.loads((root / 'discovery/discovery.json').read_text())
            self.assertEqual(set(tests), collector.UNITS | {collector.INTEGRATION})
            self.assertEqual(Counter(tests[collector.INTEGRATION]), Counter(self.names))

    def test_collect_rejects_missing_shard_or_different_discovery_or_plan(self):
        for flaw in ('missing', 'discovery', 'plan', 'report'):
            with self.subTest(flaw=flaw), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                parts = self.parts(root)
                part = parts / 'backend-part-integration-3'
                if flaw == 'missing':
                    part.rename(parts / 'unexpected')
                elif flaw == 'discovery':
                    (part / 'discovery/discovery.json').write_text(json.dumps({
                        collector.INTEGRATION: self.names[:-1]}))
                elif flaw == 'plan':
                    (part / 'shard-plan.json').write_text('[]')
                else:
                    (part / 'trx/integration-3.trx').unlink()
                with self.assertRaises(ValueError):
                    collector.collect(parts, root / 'trx', root / 'discovery')


if __name__ == '__main__':
    unittest.main()
