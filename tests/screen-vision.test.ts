/**
 * REAL-TIME SCREEN VISION — AUTOMATED UNIT & INTEGRATION TEST SUITE
 *
 * Synthetic fixtures live strictly inside this test file (never inside production capture code).
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { screenPrivacyManager } from '../src/lib/android/screen/screen-privacy-manager.js';
import {
  decodePngToRgba,
  encodeRgbaToPngBase64,
} from '../src/lib/android/screen/screen-pixel-masker.js';
import {
  AndroidCommandBridge,
} from '../src/lib/server/android-command-bridge.js';
import {
  clampScreenVisionConfig,
  classifyProtectedScreenForAction,
  classifyVisualQuestionIntent,
  computeLumaDiffRatio,
  computeVisualComparison,
  defaultScreenVisionConfig,
  describeUiNodeLocation,
  detectSmartVisionEvents,
  evaluateScreenChange,
  mapInteractionToCapability,
  resolveKnownAppLabel,
  screenVisionService,
} from '../src/lib/server/screen-vision-service.js';
import { screenAgent } from '../src/lib/agents/specialized/screen-agent.js';

const PORT = Number(process.env.TEST_PORT || process.env.DEFAULT_APP_PORT || 3000);
const HOST = process.env.TEST_HOST || '127.0.0.1';

// Minimal 1x1 transparent PNG fixture strictly for automated testing
const TEST_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function createSolidColoredTestPng(
  width: number,
  height: number,
  bgColor: [number, number, number, number] = [240, 245, 255, 255],
  sensitiveBox?: { left: number; top: number; right: number; bottom: number; color: [number, number, number, number] },
): Promise<string> {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const inBox =
        sensitiveBox &&
        x >= sensitiveBox.left &&
        x < sensitiveBox.right &&
        y >= sensitiveBox.top &&
        y < sensitiveBox.bottom;
      const c = inBox ? sensitiveBox!.color : bgColor;
      rgba[idx] = c[0];
      rgba[idx + 1] = c[1];
      rgba[idx + 2] = c[2];
      rgba[idx + 3] = c[3];
    }
  }
  return encodeRgbaToPngBase64(width, height, rgba);
}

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
    await request('/api/android/device/unregister', { method: 'POST', headers: sessionA, body: { deviceId } });
  });

  console.log('\nSecurity & Pixel Masking tests (password, OTP, IBAN, card, unknown banking app, cache hygiene):');

  await test('Real PNG pixel masking paints opaque black over password, OTP, and IBAN regions while preserving clean background', async () => {
    const pngBase64 = await createSolidColoredTestPng(120, 120, [210, 220, 235, 255], {
      left: 20,
      top: 30,
      right: 90,
      bottom: 50,
      color: [220, 40, 40, 255],
    });

    const audit = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.authapp',
      activeAppTitle: 'Vérification',
      screenText: 'Code OTP: 842910\nIBAN: FR7630006000011234567890189',
      uiHierarchy: [
        {
          id: 'pwd_input',
          className: 'android.widget.EditText',
          isPassword: true,
          text: 'TopSecret99',
          bounds: { left: 20, top: 30, right: 90, bottom: 50 },
        },
      ],
      ocrRegions: [
        { text: 'Code OTP: 842910', bounds: { left: 10, top: 65, right: 100, bottom: 80 } },
        { text: 'IBAN: FR7630006000011234567890189', bounds: { left: 10, top: 90, right: 110, bottom: 105 } },
      ],
      rawBase64: pngBase64,
      mimeType: 'image/png',
      width: 120,
      height: 120,
      isAccessibilityEnabled: true,
    });

    assert.equal(audit.actionAllowed, true);
    assert.equal(audit.unlocalizedSensitive, false);
    assert.equal(audit.pixelRedactionApplied, true);
    assert.ok(audit.sanitizedBase64, 'Expected pixel-redacted PNG output');
    assert.equal(audit.transmissionAuth?.allowedRemoteImage, true);
    assert.equal(audit.transmissionAuth?.allowedPreview, true);

    // Verify pixels inside password/OTP/IBAN regions are now solid opaque black [0, 0, 0, 255]
    const decoded = await decodePngToRgba(audit.sanitizedBase64!);
    const checkBlack = (x: number, y: number) => {
      const idx = (y * decoded.width + x) * 4;
      assert.deepEqual(
        [decoded.rgba[idx], decoded.rgba[idx + 1], decoded.rgba[idx + 2], decoded.rgba[idx + 3]],
        [0, 0, 0, 255],
        `Expected opaque black at (${x}, ${y})`,
      );
    };
    checkBlack(55, 40); // Inside password field
    checkBlack(50, 72); // Inside OTP region
    checkBlack(50, 96); // Inside IBAN region

    // Background corner outside all masked boxes must remain untouched [210, 220, 235, 255]
    const cornerIdx = (2 * decoded.width + 2) * 4;
    assert.deepEqual(
      [decoded.rgba[cornerIdx], decoded.rgba[cornerIdx + 1], decoded.rgba[cornerIdx + 2], decoded.rgba[cornerIdx + 3]],
      [210, 220, 235, 255],
    );
  });

  await test('Unlocalized OTP or password blocks original image preview and remote AI transmission', async () => {
    const rawPng = await createSolidColoredTestPng(60, 60, [200, 210, 220, 255]);
    const otpAudit = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.chat',
      activeAppTitle: 'Messages',
      screenText: 'Votre code de validation 619204 expire bientôt.',
      rawBase64: rawPng,
      mimeType: 'image/png',
      width: 60,
      height: 60,
      isAccessibilityEnabled: true,
    });

    assert.equal(otpAudit.unlocalizedSensitive, true);
    assert.equal(otpAudit.sanitizedBase64, undefined);
    assert.equal(otpAudit.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(otpAudit.transmissionAuth?.allowedRemoteText, false);
    assert.equal(otpAudit.transmissionAuth?.allowedPreview, false);

    // Non-PNG with localized sensitive node without verified native pixel redaction must fail closed
    const jpegUnmasked = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.login',
      appTitle: 'Login',
      activeAppTitle: 'Login',
      uiHierarchy: [
        {
          id: 'pwd',
          isPassword: true,
          text: 'Hunter2!',
          bounds: { left: 10, top: 10, right: 50, bottom: 30 },
        },
      ],
      rawBase64: Buffer.from('not-a-png-jpeg-bytes').toString('base64'),
      mimeType: 'image/jpeg',
      width: 100,
      height: 100,
      isAccessibilityEnabled: true,
    } as any);
    assert.equal(jpegUnmasked.sanitizedBase64, undefined);
    assert.equal(jpegUnmasked.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(jpegUnmasked.transmissionAuth?.allowedPreview, false);
  });

  await test('Disabled AccessibilityService and unknown/unlisted banking apps block remote upload and unsecure preview', async () => {
    const png = await createSolidColoredTestPng(40, 40, [180, 190, 200, 255]);

    const disabledAccessibility = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.notes',
      activeAppTitle: 'Notes',
      screenText: 'Liste de courses',
      rawBase64: png,
      mimeType: 'image/png',
      width: 40,
      height: 40,
      isAccessibilityEnabled: false,
    });
    assert.equal(disabledAccessibility.activeAppReliable, false);
    assert.equal(disabledAccessibility.sanitizedBase64, undefined);
    assert.equal(disabledAccessibility.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(disabledAccessibility.transmissionAuth?.allowedRemoteText, false);
    assert.equal(disabledAccessibility.transmissionAuth?.allowedPreview, false);

    const unlistedBankingApp = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'fr.mafinances.neobank.app',
      activeAppTitle: 'Ma Néobanque',
      screenText: 'Solde disponible 1250 EUR',
      rawBase64: png,
      mimeType: 'image/png',
      width: 40,
      height: 40,
      isAccessibilityEnabled: true,
    });
    assert.equal(unlistedBankingApp.actionAllowed, false);
    assert.equal(unlistedBankingApp.bankingAppDetected, true);
    assert.equal(unlistedBankingApp.sanitizedBase64, undefined);

    const unknownAppWithBankText = await screenPrivacyManager.auditScreenCapture({
      activePackage: '',
      activeAppTitle: '',
      screenText: 'Solde banque virement IBAN',
      rawBase64: png,
      mimeType: 'image/png',
      width: 40,
      height: 40,
      isAccessibilityEnabled: false,
    });
    assert.equal(unknownAppWithBankText.actionAllowed, false);
    assert.equal(unknownAppWithBankText.sanitizedBase64, undefined);
  });

  await test('Clean non-sensitive image passes normally and protected frame cannot be recovered from preview or cache', async () => {
    const secSession = await acquireSessionHeaders('PrivacyCheck');
    const cleanPng = await createSolidColoredTestPng(50, 50, [245, 248, 252, 255]);

    const startRes = await request('/api/screen-vision/session/start', {
      method: 'POST',
      headers: secSession,
      body: { userConsent: true, mode: 'manual', source: 'browser_display' },
    });
    assert.equal(startRes.status, 200);

    // 1. Clean non-sensitive frame produces active preview
    const cleanRes = await request('/api/screen-vision/frame', {
      method: 'POST',
      headers: secSession,
      body: {
        packageName: 'com.example.docs',
        appTitle: 'Documentation',
        ocrText: 'Bienvenue dans le manuel utilisateur.',
        imageBase64: `data:image/png;base64,${cleanPng}`,
        mimeType: 'image/png',
        width: 50,
        height: 50,
        isAccessibilityEnabled: true,
        lumaGrid: new Array(256).fill(245),
      },
    });
    assert.equal(cleanRes.status, 200);
    assert.equal(cleanRes.data.blocked, false);
    assert.ok(cleanRes.data.state.previewDataUrl?.startsWith('data:image/png;base64,'));

    // 2. Unlocalized OTP frame immediately wipes previous preview from RAM state & legacy context endpoint
    const otpRes = await request('/api/screen-vision/frame', {
      method: 'POST',
      headers: secSession,
      body: {
        packageName: 'com.example.auth',
        appTitle: 'Authentification',
        ocrText: 'Code de vérification : 774209',
        imageBase64: `data:image/png;base64,${cleanPng}`,
        mimeType: 'image/png',
        width: 50,
        height: 50,
        isAccessibilityEnabled: true,
        lumaGrid: new Array(256).fill(110),
      },
    });
    assert.equal(otpRes.status, 200);
    assert.equal(otpRes.data.state.previewDataUrl, null);
    assert.ok(!otpRes.data.state.ocrText.includes('774209'));

    const stateAfterOtp = await request('/api/screen-vision/state', { headers: secSession });
    assert.equal(stateAfterOtp.data.state.previewDataUrl, null);

    // 3. Protected credit card frame clears state and blocks /api/android/screen/context leak
    const cardRes = await request('/api/screen-vision/frame', {
      method: 'POST',
      headers: secSession,
      body: {
        packageName: 'com.android.chrome',
        appTitle: 'Paiement',
        ocrText: 'Carte 4532 1234 5678 9012',
        imageBase64: `data:image/png;base64,${cleanPng}`,
        mimeType: 'image/png',
        width: 50,
        height: 50,
        lumaGrid: new Array(256).fill(25),
      },
    });
    assert.equal(cardRes.status, 200);
    assert.equal(cardRes.data.blocked, true);
    assert.equal(cardRes.data.state.previewDataUrl, null);
    assert.equal(cardRes.data.state.ocrText, '');

    const legacyContext = await request('/api/android/screen/context', { headers: secSession });
    assert.equal(legacyContext.status, 200);
    assert.equal(legacyContext.data.screenText, '');
    assert.ok(!JSON.stringify(legacyContext.data).includes('4532'));
    assert.ok(!JSON.stringify(legacyContext.data).includes('774209'));

    await request('/api/screen-vision/session/stop', { method: 'POST', headers: secSession });
  });

  await test('Visual comprehension helpers classify intents, resolve apps, locate UI nodes, and diff screens', () => {
    assert.equal(resolveKnownAppLabel('com.android.settings', ''), 'Paramètres Android');
    assert.equal(resolveKnownAppLabel('com.whatsapp', ''), 'WhatsApp');

    assert.equal(classifyVisualQuestionIntent("Qu'est-ce qui apparaît sur mon écran ?"), 'describe_screen');
    assert.equal(classifyVisualQuestionIntent('Comment résoudre cette erreur ?'), 'error_diagnosis');
    assert.equal(classifyVisualQuestionIntent('Où dois-je cliquer ?'), 'where_to_click');
    assert.equal(classifyVisualQuestionIntent("Qu'est-ce qui a changé par rapport à avant ?"), 'compare_changes');

    assert.equal(
      describeUiNodeLocation({ left: 540, top: 1120, right: 690, bottom: 1220 }, 720, 1280),
      'en bas à droite',
    );
    assert.equal(
      describeUiNodeLocation({ left: 20, top: 30, right: 120, bottom: 110 }, 720, 1280),
      'en haut à gauche',
    );

    const delta = computeVisualComparison({
      previousPackage: 'com.example.shop',
      previousAppTitle: 'Boutique',
      previousLines: ['Catalogue', 'Article A'],
      previousButtons: ['Ajouter'],
      packageName: 'com.example.cart',
      appTitle: 'Panier',
      currentLines: ['Catalogue', 'Code promo appliqué'],
      currentButtons: ['Ajouter', 'Valider'],
      diffRatio: 0.35,
    });
    assert.ok(delta.summary.includes('Boutique'));
    assert.ok(delta.summary.includes('Panier'));
    assert.deepEqual(delta.addedLines, ['Code promo appliqué']);
    assert.deepEqual(delta.newButtons, ['Valider']);
  });

  await test('Screen Vision & ScreenAgent understand all 7 UI categories without inventing facts', async () => {
    const compSession = 'test_comprehension_7_scenarios';
    const cleanPng = await createSolidColoredTestPng(48, 48, [235, 240, 250, 255]);
    const dataUrl = `data:image/png;base64,${cleanPng}`;

    screenVisionService.startSession(compSession, {
      userConsent: true,
      mode: 'manual',
      source: 'android_bridge',
      allowRemoteAi: false,
    });

    // 1. Paramètres Android (switches ON/OFF)
    const settingsRes = await screenVisionService.analyzeQuestion(compSession, {
      query: 'Quels réglages sont activés ?',
      frame: {
        packageName: 'com.android.settings',
        appTitle: '',
        ocrText: 'Réseau et Internet\nWi-Fi\nBluetooth',
        uiHierarchy: [
          {
            id: 'sw_wifi',
            className: 'android.widget.Switch',
            text: 'Wi-Fi',
            isClickable: true,
            isCheckable: true,
            isChecked: true,
            bounds: { left: 560, top: 200, right: 680, bottom: 260 },
          },
          {
            id: 'sw_bt',
            className: 'android.widget.Switch',
            text: 'Bluetooth',
            isClickable: true,
            isCheckable: true,
            isChecked: false,
            bounds: { left: 560, top: 320, right: 680, bottom: 380 },
          },
        ],
        imageBase64: dataUrl,
        mimeType: 'image/png',
        width: 720,
        height: 1280,
        isAccessibilityEnabled: true,
      },
    });
    assert.equal(settingsRes.ok, true);
    assert.equal(settingsRes.analysis?.detectedCategory, 'settings');
    assert.ok(settingsRes.analysis?.explanation.includes('Wi-Fi'));
    assert.ok(settingsRes.analysis?.explanation.includes('activé'));
    assert.ok(settingsRes.analysis?.explanation.includes('désactivé'));

    // 2. Navigateur Web
    const webRes = await screenVisionService.analyzeQuestion(compSession, {
      query: "Qu'est-ce qui apparaît sur mon écran ?",
      frame: {
        packageName: 'com.android.chrome',
        appTitle: 'Google Chrome',
        ocrText: 'https://docs.example.org/guide\nGuide développeur\nTout accepter',
        uiHierarchy: [
          { id: 'btn_ok', className: 'android.widget.Button', text: 'Tout accepter', isClickable: true, bounds: { left: 480, top: 1080, right: 690, bottom: 1180 } },
        ],
        imageBase64: dataUrl,
        mimeType: 'image/png',
        width: 720,
        height: 1280,
        isAccessibilityEnabled: true,
      },
    });
    assert.equal(webRes.ok, true);
    assert.equal(webRes.analysis?.detectedCategory, 'web');
    assert.ok(webRes.analysis?.observedFacts.some((f) => f.includes('docs.example.org')));

    // 3. Messagerie (WhatsApp + confirmation sensible sur Envoyer)
    const msgRes = await screenVisionService.analyzeQuestion(compSession, {
      query: 'Résume cette conversation',
      frame: {
        packageName: 'com.whatsapp',
        appTitle: 'WhatsApp',
        ocrText: 'Léa : On se retrouve à 14h ?\nMoi : Oui parfait',
        uiHierarchy: [
          { id: 'msg_in', className: 'android.widget.EditText', text: 'Message', isEditable: true },
          { id: 'msg_send', className: 'android.widget.Button', text: 'Envoyer', isClickable: true, bounds: { left: 580, top: 1140, right: 690, bottom: 1240 } },
        ],
        imageBase64: dataUrl,
        mimeType: 'image/png',
        width: 720,
        height: 1280,
        isAccessibilityEnabled: true,
      },
    });
    assert.equal(msgRes.ok, true);
    assert.equal(msgRes.analysis?.detectedCategory, 'conversation');
    assert.ok(msgRes.analysis?.suggestedActions.some((a) => a.target === 'Envoyer' && a.sensitive));

    // 4. Formulaire (avec mot de passe masqué)
    const formRes = await screenVisionService.analyzeQuestion(compSession, {
      query: 'Aide-moi sur ce formulaire',
      frame: {
        packageName: 'com.example.portal',
        appTitle: 'Inscription',
        ocrText: 'Créer un profil\nAdresse e-mail',
        uiHierarchy: [
          { id: 'f_mail', className: 'android.widget.EditText', text: 'alice@example.org', isEditable: true },
          { id: 'f_pwd', className: 'android.widget.EditText', text: 'UltraSecret!42', isEditable: true, isPassword: true, bounds: { left: 40, top: 300, right: 680, bottom: 380 } },
          { id: 'f_sub', className: 'android.widget.Button', text: 'Continuer', isClickable: true, bounds: { left: 180, top: 680, right: 540, bottom: 760 } },
        ],
        ocrRegions: [{ text: 'UltraSecret!42', bounds: { left: 40, top: 300, right: 680, bottom: 380 } }],
        imageBase64: dataUrl,
        mimeType: 'image/png',
        width: 720,
        height: 1280,
        isAccessibilityEnabled: true,
      },
    });
    assert.equal(formRes.ok, true);
    assert.equal(formRes.analysis?.detectedCategory, 'form');
    assert.ok(!JSON.stringify(formRes.analysis).includes('UltraSecret!42'));

    // 5. Message d'erreur exact + diagnostic via ScreenAgent
    assert.ok(screenAgent.canHandle({ query: 'Comment résoudre cette erreur ?', sessionId: compSession }).score >= 0.85);
    const agentErrOut = await screenAgent.execute({
      query: 'Comment résoudre cette erreur ?',
      sessionId: compSession,
      context: {
        parameters: {
          frame: {
            packageName: 'com.example.sync',
            appTitle: 'Synchronisation',
            ocrText: 'Erreur réseau : HTTP 503 Service indisponible',
            uiHierarchy: [
              { id: 'btn_retry', className: 'android.widget.Button', text: 'Réessayer', isClickable: true, bounds: { left: 240, top: 820, right: 480, bottom: 900 } },
            ],
            imageBase64: dataUrl,
            mimeType: 'image/png',
            width: 720,
            height: 1280,
            isAccessibilityEnabled: true,
          },
        },
      },
    });
    assert.equal(agentErrOut.success, true);
    assert.ok(agentErrOut.reply.includes('HTTP 503'));
    assert.ok(agentErrOut.reply.includes('**Hypothèses :**'));

    // 6. Écran peu textuel (refuse d'inventer)
    const lowRes = await screenVisionService.analyzeQuestion(compSession, {
      query: "Qu'est-ce qui apparaît sur mon écran ?",
      frame: {
        packageName: 'com.example.canvas',
        appTitle: 'Lecteur média',
        ocrText: '',
        uiHierarchy: [],
        imageBase64: dataUrl,
        mimeType: 'image/png',
        width: 720,
        height: 1280,
        isAccessibilityEnabled: true,
      },
    });
    assert.equal(lowRes.ok, true);
    assert.ok(lowRes.analysis?.explanation.includes('insuffisantes'));
    assert.equal(lowRes.analysis?.suggestedActions.length, 0);

    // 7. Interface complexe (menus + localisation spatiale + comparaison multi-captures)
    await screenVisionService.ingestFrame(compSession, {
      packageName: 'com.example.orders',
      appTitle: 'Commandes',
      ocrText: 'Mes commandes\nCommande #12',
      uiHierarchy: [{ id: 'tab1', className: 'android.widget.TabWidget', text: 'Commandes', isClickable: true }],
      imageBase64: dataUrl,
      mimeType: 'image/png',
      width: 720,
      height: 1280,
      lumaGrid: new Array(256).fill(180),
      isAccessibilityEnabled: true,
    });
    await screenVisionService.ingestFrame(compSession, {
      packageName: 'com.example.orders',
      appTitle: 'Détails commande',
      ocrText: 'Mes commandes\nColis expédié\nSuivre',
      uiHierarchy: [
        { id: 'menu_top', className: 'androidx.appcompat.widget.Toolbar', contentDescription: 'Menu principal', isClickable: true, bounds: { left: 20, top: 30, right: 120, bottom: 110 } },
        { id: 'btn_track', className: 'android.widget.Button', text: 'Suivre', isClickable: true, bounds: { left: 530, top: 1120, right: 690, bottom: 1220 } },
      ],
      imageBase64: dataUrl,
      mimeType: 'image/png',
      width: 720,
      height: 1280,
      lumaGrid: new Array(256).fill(90),
      isAccessibilityEnabled: true,
    });
    const clickRes = await screenVisionService.analyzeQuestion(compSession, {
      query: 'Où dois-je cliquer ?',
    });
    assert.equal(clickRes.ok, true);
    assert.ok(clickRes.analysis?.explanation.includes('Suivre'));
    assert.ok(clickRes.analysis?.explanation.includes('en bas à droite'));
    assert.ok(clickRes.analysis?.observedFacts.some((f) => f.includes('Menu principal') && f.includes('en haut à gauche')));
    assert.ok(clickRes.analysis?.observedFacts.some((f) => f.includes('Évolution récente')));

    screenVisionService.stopSession(compSession);
  });

  console.log('\nMission 5 — Android Control Reliability, Accessibility Gating & Non-Bypass tests:');

  await test('Protected-screen classifier & command bridge enforce expiration and capability mapping', () => {
    assert.equal(mapInteractionToCapability('click'), 'screen_click');
    assert.equal(mapInteractionToCapability('scroll'), 'screen_scroll');
    assert.equal(mapInteractionToCapability('back'), 'screen_back');
    assert.equal(mapInteractionToCapability('home'), 'screen_home');
    assert.equal(mapInteractionToCapability('recents'), 'screen_recents');
    assert.equal(mapInteractionToCapability('open_app'), 'screen_open_app');
    assert.equal(mapInteractionToCapability('select_option'), 'screen_select_option');
    assert.equal(mapInteractionToCapability('fill_field'), 'screen_fill_field');
    assert.equal(mapInteractionToCapability('navigate'), 'screen_navigate');

    // Protected screens must never be bypassed
    const bankClick = classifyProtectedScreenForAction({
      sessionStatus: 'active',
      packageName: 'com.revolut.revolut',
      appTitle: 'Revolut',
      ocrText: 'Solde',
      uiHierarchy: [],
      actionType: 'click',
      target: 'Virement',
    });
    assert.equal(bankClick.blocked, true);

    const openBank = classifyProtectedScreenForAction({
      sessionStatus: 'active',
      packageName: 'com.android.launcher',
      appTitle: 'Accueil',
      ocrText: '',
      uiHierarchy: [],
      actionType: 'open_app',
      target: 'com.binance.dev',
    });
    assert.equal(openBank.blocked, true);

    // Safe exit (home / back / recents) stays permitted even when leaving blocked privacy
    const exitHome = classifyProtectedScreenForAction({
      sessionStatus: 'blocked_privacy',
      packageName: 'com.revolut.revolut',
      appTitle: 'Revolut',
      ocrText: '',
      uiHierarchy: [],
      actionType: 'home',
    });
    assert.equal(exitHome.blocked, false);

    // Bridge command expiration prevents late executed ack overwrite
    const unitSid = `unit_bridge_exp_${Date.now()}`;
    const devId = `unit_dev_${Date.now()}`;
    AndroidCommandBridge.registerDevice({
      deviceId: devId,
      sessionId: unitSid,
      deviceModel: 'Unit Pixel',
      isAccessibilityActive: true,
      capabilities: ['screen_click', 'open_app'],
    });
    const cmd = AndroidCommandBridge.enqueueCommand({
      sessionId: unitSid,
      actionType: 'screen_interaction',
      requiredCapability: 'screen_click',
      timeoutMs: 3000,
      params: { interactionType: 'click', target: 'Continuer' },
    });
    assert.equal(cmd.status, 'requested');

    const expiredCount = AndroidCommandBridge.expireStaleCommands(cmd.expiresAt + 10);
    assert.ok(expiredCount >= 1);
    const lateAck = AndroidCommandBridge.acknowledgeCommand(cmd.id, unitSid, {
      status: 'executed',
      resultPayload: { message: 'Late ack' },
    });
    assert.equal(lateAck?.status, 'expired');
    assert.equal(lateAck?.errorCode, 'COMMAND_EXPIRED');

    AndroidCommandBridge.unregisterDevice(devId, unitSid);
  });

  await test('HTTP lifecycle tests all 7 Android actions, Accessibility check, non-bypass, UI-change, target check, anti-double-click & timeout', async () => {
    const ctrlSession = await acquireSessionHeaders('Mission5Control');
    const cleanPng = await createSolidColoredTestPng(64, 64, [242, 246, 252, 255]);
    const dataUrl = `data:image/png;base64,${cleanPng}`;

    // Start Screen Vision session and ingest a rich observed screen
    const startRes = await request('/api/screen-vision/session/start', {
      method: 'POST',
      headers: ctrlSession,
      body: { userConsent: true, mode: 'manual', source: 'android_bridge' },
    });
    assert.equal(startRes.status, 200);

    const observeFrame = async (opts: {
      packageName: string;
      appTitle: string;
      ocrText: string;
      uiHierarchy: any[];
      lumaVal: number;
    }) => {
      const f = await request('/api/screen-vision/frame', {
        method: 'POST',
        headers: ctrlSession,
        body: {
          packageName: opts.packageName,
          appTitle: opts.appTitle,
          ocrText: opts.ocrText,
          uiHierarchy: opts.uiHierarchy,
          imageBase64: dataUrl,
          mimeType: 'image/png',
          width: 720,
          height: 1280,
          isAccessibilityEnabled: true,
          lumaGrid: new Array(256).fill(opts.lumaVal),
        },
      });
      assert.equal(f.status, 200);
      return f.data.state;
    };

    const s1 = await observeFrame({
      packageName: 'com.android.settings',
      appTitle: 'Paramètres Android',
      ocrText: 'Réseau et Internet\nWi-Fi\nRechercher dans les paramètres\nContinuer',
      uiHierarchy: [
        { id: 'search_input', className: 'android.widget.EditText', text: 'Rechercher', isEditable: true, bounds: { left: 40, top: 120, right: 680, bottom: 200 } },
        { id: 'sw_wifi', className: 'android.widget.Switch', text: 'Wi-Fi', isClickable: true, isCheckable: true, isChecked: true, bounds: { left: 40, top: 240, right: 680, bottom: 320 } },
        { id: 'btn_next', className: 'android.widget.Button', text: 'Continuer', isClickable: true, bounds: { left: 220, top: 1080, right: 500, bottom: 1180 } },
      ],
      lumaVal: 190,
    });

    // 1. Register device WITHOUT AccessibilityService -> UI actions blocked (503 ACCESSIBILITY_SERVICE_INACTIVE), open_app works
    const devId = `pixel_m5_${Date.now()}`;
    await request('/api/android/device/register', {
      method: 'POST',
      headers: ctrlSession,
      body: {
        deviceId: devId,
        deviceModel: 'Pixel 9 Pro',
        isAccessibilityActive: false,
        capabilities: [
          'screen_open_app', 'screen_click', 'screen_scroll', 'screen_back',
          'screen_home', 'screen_recents', 'screen_select_option', 'screen_fill_field', 'screen_navigate',
        ],
      },
    });

    const inactiveAcc = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', target: 'Continuer', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
    });
    assert.equal(inactiveAcc.status, 503);
    assert.equal(inactiveAcc.data.errorCode, 'ACCESSIBILITY_SERVICE_INACTIVE');

    // open_app does not require AccessibilityService
    const openAppAllowed = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'open_app', target: 'com.android.chrome' },
    });
    assert.equal(openAppAllowed.status, 202);
    assert.equal(openAppAllowed.data.status, 'requested');

    // Activate AccessibilityService via heartbeat
    const hb = await request('/api/android/device/heartbeat', {
      method: 'POST',
      headers: ctrlSession,
      body: { deviceId: devId, isAccessibilityActive: true },
    });
    assert.equal(hb.status, 200);

    // 2. Unjustified bare coordinates rejected (400 UNJUSTIFIED_COORDINATES)
    const bareCoords = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', x: 350, y: 600 },
    });
    assert.equal(bareCoords.status, 400);
    assert.equal(bareCoords.data.errorCode, 'UNJUSTIFIED_COORDINATES');

    // 3. Target absent from observed screen rejected (409 TARGET_NOT_FOUND)
    const missingTarget = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', target: 'BoutonInexistant', expectedPackage: s1.activePackage },
    });
    assert.equal(missingTarget.status, 409);
    assert.equal(missingTarget.data.errorCode, 'TARGET_NOT_FOUND');

    // 4. Stale / UI-changed rejection (409)
    const staleCtx = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', target: 'Continuer', capturedAtMs: Date.now() - 90_000 },
    });
    assert.equal(staleCtx.status, 409);
    assert.equal(staleCtx.data.errorCode, 'STALE_SCREEN_CONTEXT');

    const pkgChanged = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', target: 'Continuer', expectedPackage: 'com.other.app' },
    });
    assert.equal(pkgChanged.status, 409);
    assert.equal(pkgChanged.data.errorCode, 'UI_CHANGED_BEFORE_ACTION');

    // 5. All 7 interactions (+ home/recents) enqueue -> poll -> ack -> terminal status
    const actionSpecs: Array<Record<string, any>> = [
      { actionType: 'click', target: 'Continuer', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
      { actionType: 'scroll', direction: 'down', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
      { actionType: 'back', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
      { actionType: 'home', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
      { actionType: 'recents', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
      { actionType: 'select_option', target: 'Wi-Fi', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
      { actionType: 'fill_field', target: 'Rechercher', textValue: 'batterie', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
      { actionType: 'navigate', target: 'Continuer', direction: 'down', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
    ];

    const queuedIds: string[] = [];
    for (const spec of actionSpecs) {
      const res = await request('/api/screen-vision/actions', {
        method: 'POST',
        headers: ctrlSession,
        body: spec,
      });
      assert.equal(res.status, 202, `Action ${spec.actionType} failed: ${JSON.stringify(res.data)}`);
      assert.equal(res.data.status, 'requested');
      queuedIds.push(res.data.command.id);
    }

    // 6. Double-click prevention while 'click Continuer' is still in-flight
    const dupClick = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', target: 'Continuer', expectedPackage: s1.activePackage, capturedAtMs: Date.now() },
    });
    assert.equal(dupClick.status, 409);
    assert.equal(dupClick.data.errorCode, 'DOUBLE_ACTION_PREVENTED');

    // Poll & ack all queued commands
    const polled = await request(`/api/android/commands/pending?deviceId=${devId}`, { headers: ctrlSession });
    assert.equal(polled.status, 200);
    for (const cmdId of queuedIds) {
      assert.ok(polled.data.commands.some((c: any) => c.id === cmdId && c.status === 'dispatched'));
      const ack = await request(`/api/android/commands/${cmdId}/ack`, {
        method: 'POST',
        headers: ctrlSession,
        body: { status: 'executed', resultPayload: { message: 'Vérifié', postActionVerified: true } },
      });
      assert.equal(ack.status, 200);
      assert.equal(ack.data.command.status, 'executed');
    }

    // 7. Confirmation challenge rejects execution if UI changed before confirmPendingAction
    const sendChallenge = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', target: 'Envoyer le virement' },
    });
    // First confirm fails target lookup because current screen has Paramètres, so observe messaging screen first
    await observeFrame({
      packageName: 'com.whatsapp',
      appTitle: 'WhatsApp',
      ocrText: 'Alice : Bonjour\nEnvoyer',
      uiHierarchy: [{ id: 'btn_send', className: 'android.widget.Button', text: 'Envoyer', isClickable: true }],
      lumaVal: 120,
    });
    assert.ok(sendChallenge.status === 409 || sendChallenge.status === 403);

    const msgConfirmChallenge = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', target: 'Envoyer', expectedPackage: 'com.whatsapp' },
    });
    assert.equal(msgConfirmChallenge.status, 403);
    assert.equal(msgConfirmChallenge.data.requiresConfirmation, true);
    const challengeToken = msgConfirmChallenge.data.challenge.confirmationToken;

    // Now simulate app switching BEFORE the user confirms -> confirmPendingAction MUST reject (409 UI_CHANGED_BEFORE_ACTION)
    await observeFrame({
      packageName: 'com.android.chrome',
      appTitle: 'Chrome',
      ocrText: 'Page web différente\nAccueil',
      uiHierarchy: [{ id: 'btn_home', className: 'android.widget.Button', text: 'Accueil', isClickable: true }],
      lumaVal: 60,
    });
    const staleConfirm = await request('/api/screen-vision/actions/confirm', {
      method: 'POST',
      headers: ctrlSession,
      body: { confirmationToken: challengeToken },
    });
    assert.equal(staleConfirm.status, 409);
    assert.equal(staleConfirm.data.errorCode, 'UI_CHANGED_BEFORE_ACTION');

    // 8. Protected screens non-bypass (Android permission dialog & banking package & password fill)
    await observeFrame({
      packageName: 'com.google.android.permissioncontroller',
      appTitle: 'Autorisations',
      ocrText: 'Autoriser cette application à accéder à vos contacts ?\nAutoriser',
      uiHierarchy: [{ id: 'perm_allow', className: 'android.widget.Button', text: 'Autoriser', isClickable: true }],
      lumaVal: 30,
    });
    const permBypass = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'click', target: 'Autoriser' },
    });
    assert.equal(permBypass.status, 403);
    assert.equal(permBypass.data.errorCode, 'SECURITY_SCREEN_PROTECTED');

    const bankOpenBypass = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'open_app', target: 'com.revolut.revolut' },
    });
    assert.equal(bankOpenBypass.status, 403);
    assert.equal(bankOpenBypass.data.errorCode, 'SECURITY_SCREEN_PROTECTED');

    // 9. Unsupported capability check when paired device omits capability (after returning to a non-protected screen)
    await observeFrame({
      packageName: 'com.example.docs',
      appTitle: 'Lecteur',
      ocrText: 'Chapitre 1\nParagraphe suivant',
      uiHierarchy: [{ id: 'doc_scroll', className: 'android.widget.ScrollView', isScrollable: true }],
      lumaVal: 215,
    });
    const capDevId = `cap_dev_${Date.now()}`;
    await request('/api/android/device/unregister', { method: 'POST', headers: ctrlSession, body: { deviceId: devId } });
    await request('/api/android/device/register', {
      method: 'POST',
      headers: ctrlSession,
      body: {
        deviceId: capDevId,
        deviceModel: 'Minimal Device',
        isAccessibilityActive: true,
        capabilities: ['screen_back'],
      },
    });
    const unsupportedCap = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'scroll', direction: 'down' },
    });
    assert.equal(unsupportedCap.status, 503);
    assert.equal(unsupportedCap.data.status, 'unsupported');
    assert.equal(unsupportedCap.data.errorCode, 'CAPABILITY_UNSUPPORTED');

    // 10. Verify 'expired' status acknowledgement over HTTP bridge
    const backAction = await request('/api/screen-vision/actions', {
      method: 'POST',
      headers: ctrlSession,
      body: { actionType: 'back', timeoutMs: 4000 },
    });
    assert.equal(backAction.status, 202);
    const backCmdId = backAction.data.command.id;
    await request(`/api/android/commands/pending?deviceId=${capDevId}`, { headers: ctrlSession });
    const expiredAck = await request(`/api/android/commands/${backCmdId}/ack`, {
      method: 'POST',
      headers: ctrlSession,
      body: {
        status: 'expired',
        errorCode: 'COMMAND_EXPIRED',
        errorMessage: 'Délai dépassé sur le terminal Android.',
      },
    });
    assert.equal(expiredAck.status, 200);
    assert.equal(expiredAck.data.command.status, 'expired');
    assert.equal(expiredAck.data.command.errorCode, 'COMMAND_EXPIRED');

    await request('/api/android/device/unregister', { method: 'POST', headers: ctrlSession, body: { deviceId: capDevId } });
    await request('/api/screen-vision/session/stop', { method: 'POST', headers: ctrlSession });
  });

  console.log(`\nResult: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal test failure:', err);
  process.exit(1);
});
