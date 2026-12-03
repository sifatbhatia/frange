#!/bin/bash
set -euo pipefail
project_dir="$(cd "$(dirname "$0")/.." && pwd)"
build_dir="${TMPDIR:-/tmp}/frange-iphone-build"
output="${1:-$project_dir/Frange-unsigned.ipa}"
mkdir -p "$(dirname "$output")"
output="$(cd "$(dirname "$output")" && pwd)/$(basename "$output")"
xcodebuild -project "$project_dir/Frange.xcodeproj" -target 'Frange iOS' -sdk iphoneos -configuration Release CONFIGURATION_BUILD_DIR="$build_dir/products" CODE_SIGNING_ALLOWED=NO build
staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging/Payload"
cp -R "$build_dir/products/Frange.app" "$staging/Payload/"
rm -f "$output"
(cd "$staging" && /usr/bin/zip -qry "$output" Payload)
echo "Unsigned IPA: $output"
