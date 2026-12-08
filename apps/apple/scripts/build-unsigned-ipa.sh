#!/bin/bash
set -euo pipefail
project_dir="$(cd "$(dirname "$0")/.." && pwd)"
build_dir="${TMPDIR:-/tmp}/frange-iphone-build"
output="${1:-$project_dir/Interfrange-unsigned.ipa}"
mkdir -p "$(dirname "$output")"
output="$(cd "$(dirname "$output")" && pwd)/$(basename "$output")"
# A scheme build (not -target) so the local FrangeKit package is resolved and built.
xcodebuild -project "$project_dir/Frange.xcodeproj" -scheme 'Frange iOS' -configuration Release     -destination 'generic/platform=iOS' -derivedDataPath "$build_dir/derived" CODE_SIGNING_ALLOWED=NO build
app="$build_dir/derived/Build/Products/Release-iphoneos/Frange.app"
if [[ ! -f "$app/PlugIns/FrangeWidgets.appex/Info.plist" ]]; then
    echo "Missing embedded FrangeWidgets.appex in Frange.app" >&2
    exit 1
fi
staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging/Payload"
cp -R "$app" "$staging/Payload/"
# Ad-hoc sign inside-out (extension first, then app) so every Mach-O carries a valid
# LC_CODE_SIGNATURE slot and _CodeSignature/CodeResources. On-device signers like
# KravaSigner/zsign/ESign/Feather reject raw CODE_SIGNING_ALLOWED=NO bundles that lack
# LC_CODE_SIGNATURE as "corrupted".
/usr/bin/codesign --force --sign - --timestamp=none "$staging/Payload/Frange.app/PlugIns/FrangeWidgets.appex"
/usr/bin/codesign --force --sign - --timestamp=none "$staging/Payload/Frange.app"
rm -f "$output"
(cd "$staging" && /usr/bin/zip -qry "$output" Payload)
echo "Unsigned IPA: $output"
