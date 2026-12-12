/**
 * REAL-TIME SCREEN VISION — AUTOMATED UNIT & INTEGRATION TEST SUITE
 *
 * Synthetic fixtures live strictly inside this test file (never inside production capture code).
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { screenPrivacyManager } from '../src/lib/android/screen/screen-privacy-manager.js';
import {
  clampScreenVisionConfig,
  computeLumaDiffRatio,
  defaultScreenVisionConfig,
  detectSmartVisionEvents,
  evaluateScreenChange,
  screenVisionService,
} from '../src/lib/server/screen-vision-service.js';

const PORT = Number(process.env.TEST_PORT || process.env.DEFAULT_APP_PORT || 3000);
const HOST = process.env.TEST_HOST || '127.0.0.1';

// Minimal 1x1 transparent PNG fixture strictly for automated testing
const TEST_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface HttpResult {
  status: number;
  data: any;
  raw: string;
}

function request(
  path: string,
  options: { method?: string; body?: any; headers?: Record<string, string> } = {},
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const postData = options.body !== undefined ? JSON.stringify(options.body) : null;
    const headers: Record<string, string> = {
      ...(postData ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(postData)) } : {}),
      ...(options.headers || {}),
    };
    const req = http.request(
      { hostname: HOST, port: PORT, path, method: options.method || 'GET', headers, timeout: 15000 },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode || 500, data: raw ? JSON.parse(raw) : null, raw });
          } catch {
            resolve({ status: res.statusCode || 500, data: raw, raw });
          }
        });
      },
    );
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

async function acquireSessionHeaders(label: string): Promise<Record<string, string>> {
  const configuredKey = process.env.OPENJARVIS_API_KEY?.trim();
  if (configuredKey && configuredKey.length >= 16) {
    const res = await request('/api/auth/session', { method: 'POST', body: { apiKey: configuredKey } });
    assert.equal(res.status, 200, `[${label}] API key session failed`);
    return { 'X-Jarvis-Session': res.data.sessionToken };
  }
  const indexRes = await request('/', { method: 'GET', headers: { Accept: 'text/html' } });
  assert.equal(indexRes.status, 200, `[${label}] GET / failed`);
  const match = indexRes.raw.match(/<meta\s+name="jarvis-dev-bootstrap"\s+content="([^"]+)"/i);
  assert.ok(match?.[1], `[${label}] Missing dev bootstrap meta token`);
  const sessRes = await request('/api/auth/session', {
    method: 'POST',
    headers: { Origin: `http://${HOST}:${PORT}` },
    body: { bootstrapToken: match[1] },
  });
  assert.equal(sessRes.status, 200, `[${label}] Bootstrap session exchange failed`);
  return { 'X-Jarvis-Session': sessRes.data.sessionToken };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ❌ ${name} — ${err?.message || err}`);
  }
}

async function main() {
  console.log('====================================================');
  console.log('👁️  REAL-TIME SCREEN VISION TEST SUITE');
  console.log('====================================================\n');

  // --- PART 1: UNIT TESTS ---
  console.log('Unit tests (privacy, change detector, Smart Vision, memory hygiene):');

  await test('Config clamping enforces safe bounds and local-first default', () => {
    const def = defaultScreenVisionConfig();
    assert.equal(def.allowRemoteAi, false);
    assert.equal(def.mode, 'manual');
    const clamped = clampScreenVisionConfig(def, {
      intervalMs: 100,
      changeThreshold: 0.001,
      maxResolution: 4000,
      jpegQuality: 1.5,
    });
    assert.equal(clamped.intervalMs, 2000);
    assert.equal(clamped.changeThreshold, 0.02);
    assert.equal(clamped.maxResolution, 1280);
    assert.equal(clamped.jpegQuality, 0.88);
  });

  await test('Change detector skips identical frame and accepts changed/rotated frames', () => {
    const gridA = new Array(256).fill(40);
    const gridSame = new Array(256).fill(42);
    const gridDiff = new Array(256).fill(180);

    assert.ok((computeLumaDiffRatio(gridA, gridSame) || 0) < 0.02);
    assert.ok((computeLumaDiffRatio(gridA, gridDiff) || 0) > 0.5);

    const prev = {
      packageName: 'com.android.chrome',
      orientation: 'portrait' as const,
      width: 720,
      height: 1280,
      lumaGrid: gridA,
      textDigest: 'Accueil',
      imageHash: 'hash1',
    };

    const same = evaluateScreenChange({ previous: prev, current: { ...prev, lumaGrid: gridSame }, threshold: 0.08 });
    assert.equal(same.changed, false);

    const visualDelta = evaluateScreenChange({ previous: prev, current: { ...prev, lumaGrid: gridDiff }, threshold: 0.08 });
    assert.equal(visualDelta.changed, true);
    assert.equal(visualDelta.reason, 'visual_delta');

    const rotated = evaluateScreenChange({
      previous: prev,
      current: { ...prev, width: 1280, height: 720, orientation: 'landscape' },
      threshold: 0.08,
    });
    assert.equal(rotated.changed, true);
    assert.equal(rotated.reason, 'orientation_changed');
  });

  await test('Privacy manager blocks FLAG_SECURE, banking apps, credit cards and wipes image buffer', async () => {
    const flagRes = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.app',
      isFlagSecureWindow: true,
      rawBase64: TEST_PNG_BASE64,
    });
    assert.equal(flagRes.actionAllowed, false);
    assert.equal(flagRes.flagSecureViolation, true);
    assert.equal(flagRes.sanitizedBase64, undefined);

    const bankRes = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.revolut.revolut',
      screenText: 'Solde disponible',
      rawBase64: TEST_PNG_BASE64,
    });
    assert.equal(bankRes.actionAllowed, false);
    assert.equal(bankRes.bankingAppDetected, true);
    assert.equal(bankRes.sanitizedBase64, undefined);

    const cardRes = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.android.chrome',
      screenText: 'Carte 4532 1234 5678 9012',
      rawBase64: TEST_PNG_BASE64,
    });
    assert.equal(cardRes.actionAllowed, false);
    assert.equal(cardRes.sanitizedBase64, undefined);
  });

  await test('Privacy manager masks OTP codes, IBANs, and password UI nodes', () => {
    const raw = 'Votre code de vérification SMS est 482910. IBAN: FR7630006000011234567890189.';
    const clean = screenPrivacyManager.sanitizeScreenText(raw);
    assert.ok(!clean.includes('482910'), `OTP leaked: ${clean}`);
    assert.ok(!clean.includes('FR7630006000011234567890189'), `IBAN leaked: ${clean}`);
    assert.ok(clean.includes('[OTP_MASQUÉ]'));
    assert.ok(clean.includes('[IBAN_MASQUÉ]'));

    const nodes = screenPrivacyManager.sanitizeUiHierarchy([
      { id: 'n1', className: 'android.widget.EditText', isPassword: true, text: 'SuperSecret123!' },
      { id: 'n2', className: 'android.widget.Button', text: 'Continuer', isClickable: true },
    ]);
    assert.equal(nodes[0].text, '[MASQUÉ]');
    assert.equal(nodes[1].text, 'Continuer');
  });

  await test('Smart Vision event detector detects app switch, errors, forms, and settings without auto-execution', () => {
    const events = detectSmartVisionEvents({
      previousPackage: 'com.android.launcher',
      previousTitle: 'Accueil',
      previousTextDigest: 'Applications',
      packageName: 'com.android.settings',
      appTitle: 'Paramètres',
      sanitizedText: 'Erreur de synchronisation détectée',
      uiHierarchy: [
        { id: 'f1', isEditable: true, text: 'Nom' },
        { id: 'f2', isEditable: true, text: 'Serveur' },
      ],
    });
    const types = events.map((e) => e.type);
    assert.ok(types.includes('app_changed'));
    assert.ok(types.includes('error_detected'));
    assert.ok(types.includes('form_opened'));
    assert.ok(types.includes('settings_opened'));
    assert.ok(events.every((e) => e.autoExecuted === false));
  });

  await test('Memory hygiene caps rolling history at 20 entries and wipes preview on stop', async () => {
    const sid = `unit_mem_${Date.now()}`;
    const started = screenVisionService.startSession(sid, { userConsent: true, mode: 'continuous' });
    assert.equal(started.ok, true);

    for (let i = 0; i < 24; i++) {
      await screenVisionService.ingestFrame(sid, {
        packageName: 'com.example.reader',
        appTitle: `Page ${i}`,
        ocrText: `Contenu unique de la page numéro ${i}`,
        imageBase64: TEST_PNG_BASE64,
        width: 720,
        height: 1280,
      });
    }
    const mid = screenVisionService.getPublicState(sid);
    assert.equal(mid.history.length, 20, `Expected capped history of 20, got ${mid.history.length}`);
    assert.ok(mid.previewDataUrl?.startsWith('data:image/jpeg;base64,') || mid.previewDataUrl?.startsWith('data:image/png;base64,'));

    const stopped = screenVisionService.stopSession(sid);
    assert.equal(stopped.status, 'idle');
    assert.equal(stopped.previewDataUrl, null);
  });

  // --- PART 2: LIVE HTTP INTEGRATION TESTS ---
  console.log('\nIntegration tests (HTTP auth, consent, lifecycle, privacy, Android command bridge):');

  await test('Unauthenticated access to /api/screen-vision/state returns 401', async () => {
    const res = await request('/api/screen-vision/state');
    assert.equal(res.status, 401);
  });

  const sessionA = await acquireSessionHeaders('SessionA');
  const sessionB = await acquireSessionHeaders('SessionB');

  await test('Health endpoint advertises manual, continuous, smart modes & local-first default', async () => {
    const res = await request('/v1/screen/health', { headers: sessionA });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.supportedModes, ['manual', 'continuous', 'smart']);
    assert.equal(res.data.localFirstDefault, true);
    assert.equal(res.data.permanentScreenshotStorage, false);
  });

  await test('Starting session without explicit userConsent: true is rejected with 403', async () => {
    const res = await request('/api/screen-vision/session/start', {
      method: 'POST',
      headers: sessionA,
      body: { userConsent: false, mode: 'smart' },
    });
    assert.equal(res.status, 403);
  });

  await test('Full lifecycle: start -> frame -> duplicate skipped -> smart app switch + error -> analyze -> pause -> resume -> stop', async () => {
    const start = await request('/api/screen-vision/session/start', {
      method: 'POST',
      headers: sessionA,
      body: { userConsent: true, mode: 'smart', source: 'android_bridge' },
    });
    assert.equal(start.status, 200);
    assert.equal(start.data.state.status, 'active');

    const grid1 = new Array(256).fill(50);
    const f1 = await request('/api/screen-vision/frame', {
      method: 'POST',
      headers: sessionA,
      body: {
        packageName: 'com.android.chrome',
        appTitle: 'Documentation',
        ocrText: 'Guide officiel Android MediaProjection',
        imageBase64: `data:image/png;base64,${TEST_PNG_BASE64}`,
        width: 720,
        height: 1280,
        lumaGrid: grid1,
      },
    });
    assert.equal(f1.status, 200);
    assert.equal(f1.data.skipped, false);

    // Duplicate frame must be skipped
    const fDup = await request('/api/screen-vision/frame', {
      method: 'POST',
      headers: sessionA,
      body: {
        packageName: 'com.android.chrome',
        appTitle: 'Documentation',
        ocrText: 'Guide officiel Android MediaProjection',
        imageBase64: `data:image/png;base64,${TEST_PNG_BASE64}`,
        width: 720,
        height: 1280,
        lumaGrid: grid1,
      },
    });
    assert.equal(fDup.status, 200);
    assert.equal(fDup.data.skipped, true);

    // Cross-session isolation: Session B must NOT see Session A's frame or active state
    const stateB = await request('/api/screen-vision/state', { headers: sessionB });
    assert.equal(stateB.status, 200);
    assert.equal(stateB.data.state.status, 'idle');
    assert.equal(stateB.data.state.previewDataUrl, null);
    assert.equal(stateB.data.state.activePackage, '');

    // Multi-app switch with error dialog triggers Smart Vision events and local-only factual analysis
    const f2 = await request('/api/screen-vision/frame', {
      method: 'POST',
      headers: sessionA,
      body: {
        packageName: 'com.example.shop',
        appTitle: 'Commande',
        ocrText: 'Erreur réseau timeout lors du chargement. Code OTP: 913455',
        uiHierarchy: [{ id: 'btn_retry', text: 'Réessayer', isClickable: true }],
        imageBase64: `data:image/png;base64,${TEST_PNG_BASE64}`,
        width: 1280,
        height: 720,
        orientation: 'landscape',
        lumaGrid: new Array(256).fill(210),
      },
    });
    assert.equal(f2.status, 200);
    assert.equal(f2.data.skipped, false);
    const eventTypes = (f2.data.newEvents || []).map((e: any) => e.type);
    assert.ok(eventTypes.includes('app_changed'));
    assert.ok(eventTypes.includes('error_detected'));
    assert.ok(f2.data.analysis, 'Expected automatic Smart Vision analysis on significant event');
    assert.equal(f2.data.analysis.analysisSource, 'local_only');
    assert.ok(!f2.data.state.ocrText.includes('913455'), 'OTP leaked into session state');

    // Privacy block clears preview immediately
    const fBank = await request('/api/screen-vision/frame', {
      method: 'POST',
      headers: sessionA,
      body: {
        packageName: 'com.revolut.revolut',
        appTitle: 'Revolut',
        ocrText: 'Solde',
        imageBase64: `data:image/png;base64,${TEST_PNG_BASE64}`,
      },
    });
    assert.equal(fBank.status, 200);
    assert.equal(fBank.data.blocked, true);
    assert.equal(fBank.data.state.status, 'blocked_privacy');
    assert.equal(fBank.data.state.previewDataUrl, null);

    // Pause -> Resume -> Stop
    const pause = await request('/api/screen-vision/session/pause', { method: 'POST', headers: sessionA });
    assert.equal(pause.data.state.status, 'paused');
    const resume = await request('/api/screen-vision/session/resume', { method: 'POST', headers: sessionA });
    assert.equal(resume.data.state.status, 'active');
    const stop = await request('/api/screen-vision/session/stop', { method: 'POST', headers: sessionA });
    assert.equal(stop.data.state.status, 'idle');
    assert.equal(stop.data.state.previewDataUrl, null);
  });

  await test('Legacy /api/android/screen/context no longer returns hardcoded 86% battery', async () => {
    const res = await request('/api/android/screen/context', { headers: sessionB });
    assert.equal(res.status, 200);
    assert.equal(res.data.hasActiveCapture, false);
    assert.ok(!String(res.data.screenText || '').includes('86%'));
  });

  await test('Screen interaction gating: offline unsupported, sensitive confirmation token, cross-session rejection, paired ack lifecycle', async () => {
    // 1. Offline non-sensitive click -> 503 unsupported (never fabricated executed)
    const offline = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: sessionA,
      body: { actionType: 'click', target: 'Suivant' },
    });
    assert.equal(offline.status, 503);
    assert.equal(offline.data.status, 'unsupported');

    // 2. Sensitive click -> 403 requiresConfirmation with token
    const sensitive = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: sessionA,
      body: { actionType: 'click', target: 'Payer 250 €' },
    });
    assert.equal(sensitive.status, 403);
    assert.equal(sensitive.data.requiresConfirmation, true);
    const token = sensitive.data.challenge?.confirmationToken;
    assert.ok(token, 'Missing confirmationToken');

    // 3. Session B cannot confirm Session A's token
    const hijack = await request('/api/screen-vision/actions/confirm', {
      method: 'POST',
      headers: sessionB,
      body: { confirmationToken: token },
    });
    assert.equal(hijack.status, 403);

    // 4. Pair Android device on Session A, confirm token -> 202 requested -> poll -> dispatched -> ack -> executed
    const deviceId = `pixel_sv_test_${Date.now()}`;
    const reg = await request('/api/android/device/register', {
      method: 'POST',
      headers: sessionA,
      body: { deviceId, deviceModel: 'Pixel 9 Test', isAccessibilityActive: true },
    });
    assert.equal(reg.status, 200);

    const confirmed = await request('/api/screen-vision/actions/confirm', {
      method: 'POST',
      headers: sessionA,
      body: { confirmationToken: token },
    });
    assert.equal(confirmed.status, 202);
    assert.equal(confirmed.data.status, 'requested');
    const cmdId = confirmed.data.command.id;

    const polled = await request(`/api/android/commands/pending?deviceId=${deviceId}`, { headers: sessionA });
    assert.equal(polled.status, 200);
    assert.ok(polled.data.commands.some((c: any) => c.id === cmdId && c.status === 'dispatched'));

    const ack = await request(`/api/android/commands/${cmdId}/ack`, {
      method: 'POST',
      headers: sessionA,
      body: { status: 'executed', resultPayload: { message: 'Clic confirmé exécuté.' } },
    });
    assert.equal(ack.status, 200);
    assert.equal(ack.data.command.status, 'executed');

    // Cleanup synthetic paired test device
    await request(`/api/android/device/${deviceId}`, { method: 'DELETE', headers: sessionA });
  });

  console.log(`\nResult: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal test failure:', err);
  process.exit(1);
});
