#!/bin/sh
set -eu

project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
temporary_dir=$(mktemp -d "${TMPDIR:-/tmp}/miku-desktop-render.XXXXXX")
trap 'rm -rf "$temporary_dir"' EXIT HUP INT TERM

swiftc \
  "$project_root/Sources/MikuDesktop/DesktopRenderPolicy.swift" \
  "$project_root/Sources/MikuDesktop/DesktopPowerSourceMonitor.swift" \
  "$project_root/Tests/DesktopRenderPolicyTests.swift" \
  -o "$temporary_dir/desktop-render-policy-tests"

"$temporary_dir/desktop-render-policy-tests"
