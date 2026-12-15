// Founder phone test diagnostics (docs/property-intelligence/share-once-phone-test.md).
// These pin the safety properties that cannot be checked without Xcode:
// Debug-only, off by default, Release untouched, metadata only, no network,
// storage or logging.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const project = read('ios/App/App.xcodeproj/project.pbxproj');
const DIAG = 'ios/App/ShareExtension/Diagnostics';
const report = read(`${DIAG}/ShareDiagnosticsReport.swift`);
const viewController = read(`${DIAG}/ShareDiagnosticsViewController.swift`);
const xcconfig = read(`${DIAG}/ShareDiagnostics.xcconfig`);

function configBlock(id) {
  const start = project.indexOf(`${id} /* `);
  const end = project.indexOf('name = ', project.indexOf('buildSettings', start));
  return project.slice(start, end);
}
const extensionDebug = configBlock('760000000000000000000061');
const extensionRelease = configBlock('760000000000000000000062');

test('diagnostics are wired into the ShareExtension Debug configuration only', () => {
  assert.match(extensionDebug, /baseConfigurationReference = 760000000000000000000016 \/\* ShareDiagnostics\.xcconfig \*\//);
  assert.match(extensionDebug, /INFOPLIST_FILE = "\$\(FLH_SHARE_INFOPLIST\)";/);
  assert.match(extensionDebug, /SWIFT_ACTIVE_COMPILATION_CONDITIONS = "DEBUG \$\(FLH_SHARE_CONDITION\)";/);

  assert.doesNotMatch(extensionRelease, /FLH_SHARE|ShareDiagnostics|baseConfigurationReference/);
  assert.match(extensionRelease, /INFOPLIST_FILE = ShareExtension\/Info\.plist;/);
  // Only those two settings mention the switch anywhere in the project (the App target never does).
  assert.equal(project.match(/FLH_SHARE/g).length, 2);
});

test('signing settings are unchanged by the diagnostics wiring', () => {
  for (const block of [extensionDebug, extensionRelease]) {
    assert.match(block, /CODE_SIGN_STYLE = Automatic;/);
    assert.match(block, /DEVELOPMENT_TEAM = QCQYKZVAC8;/);
    assert.match(block, /PRODUCT_BUNDLE_IDENTIFIER = app\.feelslikehome\.mobile\.share;/);
    assert.doesNotMatch(block, /PROVISIONING_PROFILE|CODE_SIGN_IDENTITY|CODE_SIGN_ENTITLEMENTS/);
  }
  assert.doesNotMatch(project, /com\.apple\.security\.application-groups/);
});

test('the switch is off by default and turned on only by a git-ignored local file', () => {
  assert.match(xcconfig, /^FLH_SHARE_DIAGNOSTICS = NO$/m);
  assert.match(xcconfig, /^#include\? "ShareDiagnostics\.local\.xcconfig"$/m);
  assert.match(xcconfig, /^FLH_SHARE_INFOPLIST_NO = ShareExtension\/Info\.plist$/m);
  assert.match(xcconfig, /^FLH_SHARE_CONDITION_NO =\s*$/m);
  assert.match(read('ios/App/ShareExtension/.gitignore'), /^Diagnostics\/ShareDiagnostics\.local\.xcconfig$/m);
  const tracked = execFileSync('git', ['ls-files', DIAG], { cwd: new URL('..', import.meta.url) }).toString();
  assert.doesNotMatch(tracked, /local\.xcconfig/);
});

test('Release activation rule never accepts everything; the diagnostics plist is never bundled', () => {
  assert.doesNotMatch(read('ios/App/ShareExtension/Info.plist'), /TRUEPREDICATE/);
  const diagnosticsPlist = read(`${DIAG}/Info-Diagnostics.plist`);
  assert.match(diagnosticsPlist, /<string>TRUEPREDICATE<\/string>/);
  assert.match(diagnosticsPlist, /<string>FLH Share Test<\/string>/);
  // Not in any Copy Bundle Resources phase.
  assert.doesNotMatch(project, /Info-Diagnostics\.plist in Resources/);
});

test('diagnostic code compiles only under DEBUG && FLH_SHARE_DIAGNOSTICS', () => {
  for (const source of [report, viewController]) {
    const code = source.split('\n').filter((line) => line.trim() && !line.trim().startsWith('//'));
    assert.equal(code[0].trim(), '#if DEBUG && FLH_SHARE_DIAGNOSTICS');
    assert.equal(code.at(-1).trim(), '#endif');
  }
  const controller = read('ios/App/ShareExtension/ShareViewController.swift');
  const block = controller.slice(controller.indexOf('#if DEBUG && FLH_SHARE_DIAGNOSTICS'), controller.indexOf('#endif'));
  assert.match(block, /showShareDiagnostics\(\)/);
  assert.match(block, /#else[\s\S]*handOffFirstUsableURL/);
  assert.equal(controller.match(/showShareDiagnostics/g).length, 1);
});

test('diagnostics never send, store, log or print content', () => {
  const sources = `${report}\n${viewController}`;
  assert.doesNotMatch(sources, /URLSession|URLRequest|NWConnection|Logger|os_log|NSLog|print\(|UserDefaults|FileManager|write\(to|NSKeyedArchiver|CoreData|Keychain|SecItem/);
  // Never the full link, its path or the shared text itself.
  assert.doesNotMatch(sources, /absoluteString|\burl\.path\b|lastPathComponent|suggestedName|\.relativeString/);
  assert.doesNotMatch(sources, /extensionContext\?\.open/);
  // The pasteboard is written only from the Copy button.
  assert.equal(viewController.match(/UIPasteboard/g).length, 1);
  assert.match(viewController, /@objc private func copyReport\(\) \{\s*UIPasteboard\.general\.string = report/);
});

test('no build script, workflow or app code references the diagnostics switch', () => {
  const pkg = read('package.json');
  assert.doesNotMatch(pkg, /SHARE_DIAGNOSTICS|ShareDiagnostics/);
  const workflows = new URL('../.github/workflows/', import.meta.url);
  if (fs.existsSync(workflows)) {
    for (const file of fs.readdirSync(workflows)) assert.doesNotMatch(fs.readFileSync(new URL(file, workflows), 'utf8'), /SHARE_DIAGNOSTICS/);
  }
});
