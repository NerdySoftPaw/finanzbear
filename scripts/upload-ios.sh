#!/usr/bin/env bash
# Builds the app (iOS and the native macOS app from the same target) and uploads both to App
# Store Connect (TestFlight, Universal Purchase). Needs the Apple ID of team 56R95NY96R in
# Xcode → Settings → Accounts. Version = MARKETING_VERSION in apps/ios/project.yml, build
# number = timestamp (same for both platforms). Usage: scripts/upload-ios.sh [ios|macos|all]
set -euo pipefail
cd "$(dirname "$0")/../apps/ios"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
build="$(date +%Y%m%d%H%M)"
xcodegen >/dev/null
cat > "$tmp/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>56R95NY96R</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
platforms="${1:-all}"
upload() { # $1 = iOS | macOS
  local dest="generic/platform=$1" arc="$tmp/finanzbear-$1.xcarchive"
  xcodebuild archive -project Finanzbear.xcodeproj -scheme Finanzbear -configuration Release \
    -destination "$dest" -archivePath "$arc" -derivedDataPath "$tmp/dd-$1" \
    -allowProvisioningUpdates CURRENT_PROJECT_VERSION="$build" | grep -E "error:|ARCHIVE" || true
  [ -d "$arc" ] || { echo "Archiv ($1) fehlgeschlagen" >&2; exit 1; }
  xcodebuild -exportArchive -archivePath "$arc" -exportOptionsPlist "$tmp/export.plist" \
    -exportPath "$tmp/export-$1" -allowProvisioningUpdates 2>&1 | grep -E "error|Upload succeeded|EXPORT"
}
[ "$platforms" = macos ] || upload iOS
[ "$platforms" = ios ] || upload macOS
echo "Hochgeladen: Build $build – erscheint nach der Verarbeitung in TestFlight."
