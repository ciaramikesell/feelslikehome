#!/bin/sh
# Xcode Cloud runs this after cloning and before it resolves packages (#238).
# The app's Capacitor packages live in node_modules, and its web config is
# generated; neither is in Git, so both are made here. No secrets are needed.
set -eu

cd "$CI_PRIMARY_REPOSITORY_PATH"

# The Capacitor CLI needs Node 22 or later. Xcode Cloud has Homebrew, not Node.
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
brew install node@24
PATH="$(brew --prefix node@24)/bin:$PATH"
export PATH
node --version

npm ci --ignore-scripts --no-audit --no-fund

# A release always loads Production, never a Preview address.
unset CAP_SERVER_URL
npx cap sync ios
grep -q '"url": "https://feelslikehome.app"' ios/App/App/capacitor.config.json || {
  echo "error: the app would not load https://feelslikehome.app" >&2
  exit 1
}

# Sync rewrites Package.swift when a Capacitor version changes. Package.resolved
# must be updated with it, because Xcode Cloud does not resolve versions itself.
git diff --exit-code -- ios || {
  echo "error: run 'npx cap sync ios', resolve packages in Xcode, and commit the changes" >&2
  exit 1
}
