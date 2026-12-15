import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASH = ('C:/Program Files/Git/bin/bash.exe' if os.name == 'nt' else shutil.which('bash'))


@unittest.skipUnless(BASH and Path(BASH).exists(), 'Bash is required')
class CiChromiumTests(unittest.TestCase):
    def install(self, *, sources=True, deps_exit=0, browser_exit=0):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            (work / 'bin').mkdir()
            script = (ROOT / 'scripts/Install-CiChromium.sh').read_text(encoding='utf-8')
            script = script.replace('/etc/apt/sources.list.d/ubuntu.sources', 'ubuntu.sources')
            (work / 'install.sh').write_text(script, encoding='utf-8', newline='\n')
            if sources:
                (work / 'ubuntu.sources').write_text('Signed-By: /ubuntu-archive-keyring.gpg\n')
            commands = {
                'sudo': '#!/usr/bin/env bash\nexport TEST_ELEVATED=1\nexec "$@"\n',
                'node': '''#!/usr/bin/env bash
printf '%s elevated=%s\\n' "$*" "${TEST_ELEVATED:-0}" >> calls
if [[ "$2" = install-deps ]]; then
  cat "$APT_CONFIG" > apt-config-copy
  printf '%s' "$APT_CONFIG" > apt-config-path
  exit "$TEST_DEPS_EXIT"
fi
exit "$TEST_BROWSER_EXIT"
''',
            }
            for name, content in commands.items():
                command = work / 'bin' / name
                command.write_text(content, encoding='utf-8', newline='\n')
                command.chmod(0o755)
            result = subprocess.run(
                [BASH, '-c', 'export PATH="$PWD/bin:$PATH"; bash ./install.sh'],
                cwd=work, capture_output=True, text=True,
                env={**os.environ, 'TEST_DEPS_EXIT': str(deps_exit),
                     'TEST_BROWSER_EXIT': str(browser_exit)},
            )
            calls = (work / 'calls').read_text() if (work / 'calls').exists() else ''
            config = (work / 'apt-config-copy').read_text() if (work / 'apt-config-copy').exists() else ''
            if (work / 'apt-config-path').exists():
                cleanup = subprocess.run(
                    [BASH, '-c', 'test ! -e "$(cat apt-config-path)"'], cwd=work,
                )
                self.assertEqual(cleanup.returncode, 0, 'Temporary APT config was not removed')
            return result, calls, config

    def test_uses_signed_ubuntu_sources_and_downloads_browser_without_sudo(self):
        result, calls, config = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls.splitlines(), [
            'node_modules/playwright-core/cli.js install-deps chromium elevated=1',
            'node_modules/playwright-core/cli.js install chromium elevated=0',
        ])
        self.assertIn('Dir::Etc::sourcelist "ubuntu.sources";', config)
        self.assertIn('Dir::Etc::sourceparts "-";', config)
        self.assertIn('APT::Update::Error-Mode "any";', config)
        self.assertNotIn('AllowUnauthenticated', config)
        self.assertNotIn('AllowInsecureRepositories', config)

    def test_missing_ubuntu_sources_fails_before_installation(self):
        result, calls, _ = self.install(sources=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Expected Ubuntu 24.04 APT sources', result.stderr)
        self.assertEqual(calls, '')

    def test_dependency_failure_stops_browser_download_and_preserves_exit_code(self):
        result, calls, _ = self.install(deps_exit=100)
        self.assertEqual(result.returncode, 100)
        self.assertEqual(len(calls.splitlines()), 1)

    def test_browser_download_failure_is_not_masked(self):
        result, _, _ = self.install(browser_exit=7)
        self.assertEqual(result.returncode, 7)

    def test_both_ci_browser_jobs_use_the_same_installer(self):
        workflow = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        self.assertEqual(workflow.count('run: bash scripts/Install-CiChromium.sh'), 2)
        self.assertNotIn('playwright-core install --with-deps', workflow)


if __name__ == '__main__':
    unittest.main()
