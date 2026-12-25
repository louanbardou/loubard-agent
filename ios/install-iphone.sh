#!/usr/bin/env bash
# Construit et installe BusinessAgent sur l'iPhone branché (mode développeur activé, déverrouillé).
set -euo pipefail
cd "$(dirname "$0")"
xcodegen -q
ID=$(xcrun devicectl list devices 2>/dev/null | awk '/iPhone/ && !/unavailable/' | grep -oE '[0-9A-F]{8}-([0-9A-F]{4}-){3}[0-9A-F]{12}' | head -1 || true)
[ -n "$ID" ] || { echo "Aucun iPhone disponible : branche-le, déverrouille-le, « Se fier à cet ordinateur », Mode développeur."; exit 1; }
xcodebuild -project BusinessAgent.xcodeproj -scheme BusinessAgent -destination 'generic/platform=iOS' -derivedDataPath build -allowProvisioningUpdates -allowProvisioningDeviceRegistration -quiet build
xcrun devicectl device install app --device "$ID" build/Build/Products/Debug-iphoneos/BusinessAgent.app
xcrun devicectl device process launch --device "$ID" com.example.loubardagent
