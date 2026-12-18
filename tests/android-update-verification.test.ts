import assert from 'assert';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import {
  clearAndroidUpdateManifestCache,
  computeSha256Hex,
  validateManifestPayload,
  validateRemoteReleaseUrl,
  verifyApkArtifactIntegrity,
} from '../src/lib/server/android-update-service.js';

const API_KEY = 'jarvis_update_test_key_0123456789abcdef';
const VALID_CERT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff';
const OTHER_CERT = '9999999999999999999999999999999999999999999999999999999999999999';
const FAKE_APK_BYTES = Buffer.from('assistante-verified-companion-apk-v1.0.2');
const VALID_APK_SHA256 = computeSha256Hex(FAKE_APK_BYTES);

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`❌ [FAIL] ${name} -> ${err?.message || err}`);
    failed++;
  }
}

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        return reject(new Error('Failed to get free port'));
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not become healthy within timeout');
}

function killProcessGroup(proc: ChildProcess): void {
  if (!proc.pid) return;
  try {
    process.kill(-proc.pid, 'SIGKILL');
  } catch {
    try {
      proc.kill('SIGKILL');
    } catch {}
  }
}

async function startManifestServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const port = await getFreePort();
  const srv = http.createServer(handler);
  await new Promise<void>((resolve) => srv.listen(port, '127.0.0.1', () => resolve()));
  return {
    url: `http://127.0.0.1:${port}/manifest.json`,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

async function startJarvisServer(extraEnv: Record<string, string | undefined>): Promise<{
  baseUrl: string;
  stop: () => Promise<void>;
}> {
  const port = await getFreePort();
  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const child = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(port),
      OPENJARVIS_API_KEY: API_KEY,
      OPENJARVIS_DISABLE_VITE: 'true',
      ANDROID_UPDATE_ALLOW_TEST_LOCALHOST: 'true',
      ...extraEnv,
    },
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseUrl);
  } catch (err) {
    killProcessGroup(child);
    throw err;
  }

  return {
    baseUrl,
    stop: async () => {
      killProcessGroup(child);
      await new Promise((r) => setTimeout(r, 150));
    },
  };
}

async function registerAndroidDevice(
  baseUrl: string,
  overrides: Record<string, unknown> = {},
): Promise<void> {
  const res = await fetch(`${baseUrl}/api/android/device/register`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      deviceId: 'android_test_pixel9',
      deviceModel: 'Google Pixel 9',
      androidVersion: 'Android 15 (API 35)',
      androidSdk: 35,
      securityPatch: '2025-12-05',
      appVersion: '1.0.1',
      appVersionCode: 2,
      signingCertSha256: VALID_CERT,
      capabilities: ['screen_vision'],
      ...overrides,
    }),
  });
  assert.strictEqual(res.status, 200, 'Device registration failed');
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openjarvis-update-test-'));

  try {
    // 1. Unit SSRF & Manifest schema/integrity checks
    await runTest('1. Validation URL SSRF & vérification d’intégrité APK (SHA-256 + certificat)', async () => {
      clearAndroidUpdateManifestCache();
      assert.strictEqual(validateRemoteReleaseUrl('http://example.com/manifest.json').ok, false);
      assert.strictEqual(validateRemoteReleaseUrl('https://192.168.1.50/manifest.json').ok, false);
      assert.strictEqual(validateRemoteReleaseUrl('https://user:pass@example.com/manifest.json').ok, false);
      assert.strictEqual(validateRemoteReleaseUrl('https://releases.openjarvis.dev/manifest.json').ok, true);

      const badManifest = validateManifestPayload({
        versionName: '1.0.2',
        versionCode: 3,
        releaseDate: '2026-01-01T00:00:00Z',
        downloadUrl: 'https://releases.openjarvis.dev/app.apk',
        sha256: 'not-a-sha256',
        minAndroidSdk: 26,
        signingCertSha256: VALID_CERT,
        releaseNotes: 'Fix',
        isCritical: false,
      });
      assert.strictEqual(badManifest.ok, false);

      const tampered = verifyApkArtifactIntegrity({
        actualSha256: computeSha256Hex(Buffer.from('tampered-apk')),
        expectedSha256: VALID_APK_SHA256,
        actualSigningCertSha256: VALID_CERT,
        expectedSigningCertSha256: VALID_CERT,
      });
      assert.strictEqual(tampered.ok, false);
      if (!tampered.ok) assert.strictEqual(tampered.code, 'SHA256_MISMATCH');

      const badCert = verifyApkArtifactIntegrity({
        actualSha256: VALID_APK_SHA256,
        expectedSha256: VALID_APK_SHA256,
        actualSigningCertSha256: OTHER_CERT,
        expectedSigningCertSha256: VALID_CERT,
      });
      assert.strictEqual(badCert.ok, false);
      if (!badCert.ok) assert.strictEqual(badCert.code, 'SIGNATURE_MISMATCH');

      const good = verifyApkArtifactIntegrity({
        actualSha256: VALID_APK_SHA256,
        expectedSha256: VALID_APK_SHA256,
        actualSigningCertSha256: VALID_CERT.toUpperCase(),
        expectedSigningCertSha256: VALID_CERT,
      });
      assert.strictEqual(good.ok, true);
    });

    // 2. Offline device + Unconfigured remote source (honest reporting, no fake up-to-date)
    await runTest('2. Hors ligne & source distante non configurée : jamais déclaré à jour', async () => {
      const srv = await startJarvisServer({
        OPENJARVIS_DATA_DIR: path.join(tempDir, 's2'),
        ANDROID_UPDATE_MANIFEST_URL: '',
        ANDROID_UPDATE_GITHUB_REPO: '',
      });
      try {
        // Offline check
        const offlineRes = await fetch(`${srv.baseUrl}/api/android/system-update/check`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        assert.strictEqual(offlineRes.status, 200);
        const offlineJson: any = await offlineRes.json();
        assert.strictEqual(offlineJson.deviceConnected, false);
        assert.strictEqual(offlineJson.status, 'offline');
        assert.strictEqual(offlineJson.isUpdateAvailable, false);
        assert.strictEqual(offlineJson.operatingSystem.canAutoInstallOsUpdates, false);

        // Apply while offline -> 503
        const applyOffline = await fetch(`${srv.baseUrl}/api/android/system-update/apply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'companion_apk' }),
        });
        assert.strictEqual(applyOffline.status, 503);

        // Connected device but unconfigured remote source -> unavailable, not up_to_date
        await registerAndroidDevice(srv.baseUrl);
        const onlineUnconf = await fetch(`${srv.baseUrl}/api/android/system-update/check`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const json2: any = await onlineUnconf.json();
        assert.strictEqual(json2.deviceConnected, true);
        assert.strictEqual(json2.remoteSourceConfigured, false);
        assert.strictEqual(json2.status, 'unavailable');
        assert.strictEqual(json2.isUpdateAvailable, false);
        assert.strictEqual(json2.operatingSystem.securityPatchLevel, '2025-12-05');
        assert.strictEqual(json2.operatingSystem.canAutoInstallOsUpdates, false);

        const applyUnconf = await fetch(`${srv.baseUrl}/api/android/system-update/apply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'companion_apk' }),
        });
        assert.strictEqual(applyUnconf.status, 503);
      } finally {
        await srv.stop();
      }
    });

    // 3. Valid remote update available + Cache + Real companion_app_update & os_settings commands (no fake QPR2)
    await runTest('3. Release distante valide (v1.0.2 / build 3) + séparation APK vs OS Settings', async () => {
      let manifestHits = 0;
      const manifestSrv = await startManifestServer((_req, res) => {
        manifestHits++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            versionName: '1.0.2',
            versionCode: 3,
            releaseDate: '2026-03-10T10:00:00Z',
            downloadUrl: 'https://releases.openjarvis.example/assistante-1.0.2.apk',
            sha256: VALID_APK_SHA256,
            minAndroidSdk: 26,
            signingCertSha256: VALID_CERT,
            releaseNotes: 'Amélioration Screen Vision et stabilité pont Android',
            isCritical: true,
            downloadSizeMb: 18.4,
          }),
        );
      });

      const srv = await startJarvisServer({
        OPENJARVIS_DATA_DIR: path.join(tempDir, 's3'),
        ANDROID_UPDATE_MANIFEST_URL: manifestSrv.url,
        ANDROID_UPDATE_SIGNING_CERT_SHA256: VALID_CERT,
        ANDROID_UPDATE_CACHE_TTL_MS: '60000',
      });

      try {
        await registerAndroidDevice(srv.baseUrl);
        const r1 = await fetch(`${srv.baseUrl}/api/android/system-update/check`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const j1: any = await r1.json();
        assert.strictEqual(j1.status, 'update_available');
        assert.strictEqual(j1.isUpdateAvailable, true);
        assert.strictEqual(j1.companionApp.latestVersionName, '1.0.2');
        assert.strictEqual(j1.companionApp.latestVersionCode, 3);
        assert.strictEqual(j1.companionApp.sha256, VALID_APK_SHA256);
        assert.strictEqual(j1.companionApp.signatureValid, true);
        assert.strictEqual(j1.companionApp.integrityVerified, true);
        assert.strictEqual(j1.downloadSizeMb, 18.4);
        assert.strictEqual(j1.operatingSystem.securityPatchLevel, '2025-12-05');
        assert.strictEqual(j1.operatingSystem.canAutoInstallOsUpdates, false);

        // Cache hit verification
        const r2 = await fetch(`${srv.baseUrl}/api/android/system-update/check`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const j2: any = await r2.json();
        assert.strictEqual(j2.cacheHit, true);
        assert.strictEqual(manifestHits, 1);

        // Trigger companion_apk apply -> enqueues companion_app_update with SHA-256 & cert (no fake QPR2!)
        const applyRes = await fetch(`${srv.baseUrl}/api/android/system-update/apply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'companion_apk' }),
        });
        assert.strictEqual(applyRes.status, 202);
        const applyJson: any = await applyRes.json();
        assert.strictEqual(applyJson.canAutoInstallOsUpdates, false);
        assert.ok(!JSON.stringify(applyJson).includes('QPR2'), 'Fake QPR2 build string must never appear');

        // Trigger os_settings apply -> enqueues open_system_update_settings
        const osRes = await fetch(`${srv.baseUrl}/api/android/system-update/apply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'os_settings' }),
        });
        assert.strictEqual(osRes.status, 202);
        const osJson: any = await osRes.json();
        assert.strictEqual(osJson.canAutoInstallOsUpdates, false);

        // Inspect queued commands for Android device
        const pendingRes = await fetch(`${srv.baseUrl}/api/android/commands/pending?deviceId=android_test_pixel9`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const pendingJson: any = await pendingRes.json();
        const actions = pendingJson.commands.map((c: any) => c.actionType);
        assert.ok(actions.includes('companion_app_update'));
        assert.ok(actions.includes('open_system_update_settings'));
      } finally {
        await srv.stop();
        await manifestSrv.close();
      }
    });

    // 4. Up to date & Downgrade blocked
    await runTest('4. Version à jour (build 3 == 3) & blocage strict de rétrogradation (build 1 < 2)', async () => {
      let servedBuild = 3;
      let servedVersion = '1.0.2';
      const manifestSrv = await startManifestServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            versionName: servedVersion,
            versionCode: servedBuild,
            releaseDate: '2026-03-10T10:00:00Z',
            downloadUrl: 'https://releases.openjarvis.example/assistante.apk',
            sha256: VALID_APK_SHA256,
            minAndroidSdk: 26,
            signingCertSha256: VALID_CERT,
            releaseNotes: 'Release test',
            isCritical: false,
          }),
        );
      });

      const srv = await startJarvisServer({
        OPENJARVIS_DATA_DIR: path.join(tempDir, 's4'),
        ANDROID_UPDATE_MANIFEST_URL: manifestSrv.url,
        ANDROID_UPDATE_CACHE_TTL_MS: '0',
      });

      try {
        await registerAndroidDevice(srv.baseUrl, { appVersion: '1.0.2', appVersionCode: 3 });
        const upRes = await fetch(`${srv.baseUrl}/api/android/system-update/check?refresh=1`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const upJson: any = await upRes.json();
        assert.strictEqual(upJson.status, 'up_to_date');
        assert.strictEqual(upJson.isUpdateAvailable, false);
        assert.strictEqual(upJson.companionApp.downgradeBlocked, false);

        const applyUp = await fetch(`${srv.baseUrl}/api/android/system-update/apply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'companion_apk' }),
        });
        assert.strictEqual(applyUp.status, 200);
        const applyUpJson: any = await applyUp.json();
        assert.strictEqual(applyUpJson.alreadyUpToDate, true);

        // Downgrade scenario: remote build 1 < device build 3
        servedBuild = 1;
        servedVersion = '1.0.0';
        const downRes = await fetch(`${srv.baseUrl}/api/android/system-update/check?refresh=1`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const downJson: any = await downRes.json();
        assert.strictEqual(downJson.status, 'downgrade_blocked');
        assert.strictEqual(downJson.isUpdateAvailable, false);
        assert.strictEqual(downJson.companionApp.downgradeBlocked, true);

        const applyDown = await fetch(`${srv.baseUrl}/api/android/system-update/apply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'companion_apk' }),
        });
        assert.strictEqual(applyDown.status, 409);
        const applyDownJson: any = await applyDown.json();
        assert.strictEqual(applyDownJson.errorCode, 'DOWNGRADE_BLOCKED');
      } finally {
        await srv.stop();
        await manifestSrv.close();
      }
    });

    // 5. Signing certificate mismatch & SDK incompatibility blocked
    await runTest('5. Blocage certificat non concordant (403) et SDK incompatible (409)', async () => {
      let currentCert = OTHER_CERT;
      let currentMinSdk = 26;
      const manifestSrv = await startManifestServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            versionName: '1.1.0',
            versionCode: 5,
            releaseDate: '2026-03-10T10:00:00Z',
            downloadUrl: 'https://releases.openjarvis.example/assistante-1.1.0.apk',
            sha256: VALID_APK_SHA256,
            minAndroidSdk: currentMinSdk,
            signingCertSha256: currentCert,
            releaseNotes: 'Major update',
            isCritical: false,
          }),
        );
      });

      const srv = await startJarvisServer({
        OPENJARVIS_DATA_DIR: path.join(tempDir, 's5'),
        ANDROID_UPDATE_MANIFEST_URL: manifestSrv.url,
        ANDROID_UPDATE_SIGNING_CERT_SHA256: VALID_CERT,
        ANDROID_UPDATE_CACHE_TTL_MS: '0',
      });

      try {
        await registerAndroidDevice(srv.baseUrl, { androidSdk: 30, androidVersion: 'Android 11 (API 30)' });
        const sigRes = await fetch(`${srv.baseUrl}/api/android/system-update/check?refresh=1`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const sigJson: any = await sigRes.json();
        assert.strictEqual(sigJson.status, 'signature_mismatch');
        assert.strictEqual(sigJson.companionApp.signatureValid, false);
        assert.strictEqual(sigJson.isUpdateAvailable, false);

        const applySig = await fetch(`${srv.baseUrl}/api/android/system-update/apply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'companion_apk' }),
        });
        assert.strictEqual(applySig.status, 403);

        // Now fix cert, raise minAndroidSdk > 30
        currentCert = VALID_CERT;
        currentMinSdk = 34;
        const sdkRes = await fetch(`${srv.baseUrl}/api/android/system-update/check?refresh=1`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const sdkJson: any = await sdkRes.json();
        assert.strictEqual(sdkJson.status, 'incompatible_sdk');
        assert.strictEqual(sdkJson.companionApp.sdkCompatible, false);
        assert.strictEqual(sdkJson.isUpdateAvailable, false);

        const applySdk = await fetch(`${srv.baseUrl}/api/android/system-update/apply`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'companion_apk' }),
        });
        assert.strictEqual(applySdk.status, 409);
      } finally {
        await srv.stop();
        await manifestSrv.close();
      }
    });

    // 6. Corrupt JSON manifest & Unreachable remote server
    await runTest('6. Manifest JSON corrompu & serveur distant injoignable : échec propre (error / 503)', async () => {
      const corruptSrv = await startManifestServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{corrupted-json');
      });

      const srv1 = await startJarvisServer({
        OPENJARVIS_DATA_DIR: path.join(tempDir, 's6a'),
        ANDROID_UPDATE_MANIFEST_URL: corruptSrv.url,
        ANDROID_UPDATE_CACHE_TTL_MS: '0',
      });
      try {
        await registerAndroidDevice(srv1.baseUrl);
        const r = await fetch(`${srv1.baseUrl}/api/android/system-update/check?refresh=1`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const j: any = await r.json();
        assert.strictEqual(j.status, 'error');
        assert.strictEqual(j.remoteCheckStatus, 'invalid_manifest');
        assert.strictEqual(j.isUpdateAvailable, false);
      } finally {
        await srv1.stop();
        await corruptSrv.close();
      }

      const deadPort = await getFreePort();
      const srv2 = await startJarvisServer({
        OPENJARVIS_DATA_DIR: path.join(tempDir, 's6b'),
        ANDROID_UPDATE_MANIFEST_URL: `http://127.0.0.1:${deadPort}/manifest.json`,
        ANDROID_UPDATE_CACHE_TTL_MS: '0',
      });
      try {
        await registerAndroidDevice(srv2.baseUrl);
        const r = await fetch(`${srv2.baseUrl}/api/android/system-update/check?refresh=1`, {
          headers: { Authorization: `Bearer ${API_KEY}` },
        });
        const j: any = await r.json();
        assert.strictEqual(j.status, 'error');
        assert.strictEqual(j.remoteCheckStatus, 'unreachable');
        assert.strictEqual(j.isUpdateAvailable, false);
      } finally {
        await srv2.stop();
      }
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log(`\n=== RÉSUMÉ MISES À JOUR ANDROID PHASE 3 : ${passed}/${passed + failed} réussi(s), ${failed} échec(s) ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
