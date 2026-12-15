#!/usr/bin/env bash
set -euo pipefail

# Chromium libraries come from Ubuntu, not the runner's unrelated vendor feeds.
# Scope APT to the existing signed Ubuntu sources without changing the runner.
ubuntu_sources=/etc/apt/sources.list.d/ubuntu.sources
if [[ ! -s "$ubuntu_sources" ]]; then
  echo "Expected Ubuntu 24.04 APT sources: $ubuntu_sources" >&2
  exit 1
fi

apt_config=$(mktemp)
trap 'rm -f "$apt_config"' EXIT
cat > "$apt_config" <<EOF
Dir::Etc::sourcelist "$ubuntu_sources";
Dir::Etc::sourceparts "-";
APT::Update::Error-Mode "any";
EOF

# Run only the OS installer as root so APT_CONFIG survives sudo. Keep the browser
# download in the runner user's cache, where the tests expect to find it.
sudo env APT_CONFIG="$apt_config" "$(command -v node)" node_modules/playwright-core/cli.js install-deps chromium
node node_modules/playwright-core/cli.js install chromium
