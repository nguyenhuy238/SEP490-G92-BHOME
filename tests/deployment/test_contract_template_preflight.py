import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


@unittest.skipUnless(os.name == 'posix' and shutil.which('bash'), 'Requires POSIX Bash')
class ContractTemplatePreflightTests(unittest.TestCase):
    def check(self, result='t', docker_exit=0, git_exit=0, target='staging'):
        source = (Path(__file__).resolve().parents[2] / 'deploy/vps/deploy-release.sh').read_text()
        start = source.index('# The public-table checksum')
        end = source.index('# Use the container', start)
        with tempfile.TemporaryDirectory() as directory:
            script = '''set -euo pipefail
run=$1; target=$2; sha=synthetic; pg=synthetic
git() { printf 'SELECT true;'; return "$GIT_EXIT"; }
docker() {
  [[ "$*" == *'default_transaction_read_only=on'* ]] || return 91
  [[ "$*" == *'-X -v ON_ERROR_STOP=1'* ]] || return 92
  if [ "$target" = staging ]; then
    [[ "$*" == *'bhome_compact24_dev_f723d9c0ff6acd3c4cce870df1e72989'* ]] || return 93
  else
    [[ "$*" == *'sh bhome' ]] || return 94
  fi
  cat >/dev/null
  printf '%s\\n' "$SCHEMA_RESULT"
  return "$DOCKER_EXIT"
}
''' + source[start:end] + '\nprintf "PREFLIGHT_PASS\\n"\n'
            return subprocess.run(['bash', '-c', script, 'preflight', directory, target],
                                  capture_output=True, text=True, env={**os.environ,
                                  'SCHEMA_RESULT': result, 'DOCKER_EXIT': str(docker_exit), 'GIT_EXIT': str(git_exit)})

    def test_complete_schema_allows_both_targets(self):
        for target in ('staging', 'production'):
            with self.subTest(target=target):
                result = self.check(target=target)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, 'PREFLIGHT_PASS\n')

    def test_missing_partial_or_malformed_schema_stops_release(self):
        for value in ('f', '', 't\nt', 'unknown'):
            with self.subTest(value=value):
                result = self.check(value)
                self.assertEqual(result.returncode, 5)
                self.assertNotIn('PREFLIGHT_PASS', result.stdout)
                self.assertIn('20261201000100_ContractTemplateManagement', result.stderr)

    def test_database_failure_stops_release(self):
        result = self.check(docker_exit=9)
        self.assertEqual(result.returncode, 9)
        self.assertNotIn('PREFLIGHT_PASS', result.stdout)

    def test_missing_artifact_stops_before_database_probe(self):
        result = self.check(git_exit=8)
        self.assertEqual(result.returncode, 8)
        self.assertNotIn('PREFLIGHT_PASS', result.stdout)
