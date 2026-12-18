/**
 * MANDATORY SCREEN VISION PRIVACY & NON-TRANSMISSION TEST SUITE
 *
 * Verifies without altering or weakening existing sensitive detection:
 * 1. Detected passwords are masked in UI nodes, text, and PNG pixels.
 * 2. OTP / 2FA codes are protected (masked when localized, blocked when unlocalized).
 * 3. IBAN numbers are protected (masked when localized, blocked when unlocalized).
 * 4. Credit card numbers are blocked and scrubbed everywhere.
 * 5. Insecure / unredacted / protected images are NEVER transmitted remotely
 *    (verified via network fetch interception even when allowRemoteAi: true).
 */

import assert from 'node:assert/strict';
import { screenPrivacyManager } from '../src/lib/android/screen/screen-privacy-manager.js';
import { decodePngToRgba, encodeRgbaToPngBase64 } from '../src/lib/android/screen/screen-pixel-masker.js';
import { screenVisionService } from '../src/lib/server/screen-vision-service.js';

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

async function makeTestPng(
  width = 160,
  height = 160,
  bg: [number, number, number, number] = [235, 240, 248, 255],
  highlight?: { left: number; top: number; right: number; bottom: number; color: [number, number, number, number] },
): Promise<string> {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const inBox =
        highlight &&
        x >= highlight.left &&
        x < highlight.right &&
        y >= highlight.top &&
        y < highlight.bottom;
      const c = inBox ? highlight!.color : bg;
      rgba[idx] = c[0];
      rgba[idx + 1] = c[1];
      rgba[idx + 2] = c[2];
      rgba[idx + 3] = c[3];
    }
  }
  return encodeRgbaToPngBase64(width, height, rgba);
}

async function assertBlackBox(base64Png: string, x: number, y: number, label: string) {
  const decoded = await decodePngToRgba(base64Png);
  const idx = (y * decoded.width + x) * 4;
  assert.deepEqual(
    [decoded.rgba[idx], decoded.rgba[idx + 1], decoded.rgba[idx + 2], decoded.rgba[idx + 3]],
    [0, 0, 0, 255],
    `${label}: expected opaque black pixel at (${x}, ${y})`,
  );
}

async function main() {
  console.log('====================================================');
  console.log('🛡️  SCREEN VISION MANDATORY PRIVACY TEST SUITE');
  console.log('====================================================\n');

  await test('1. Detected passwords are masked in UI hierarchy, text, and PNG pixels', async () => {
    const png = await makeTestPng(160, 160, [240, 242, 248, 255], {
      left: 15,
      top: 20,
      right: 140,
      bottom: 50,
      color: [220, 30, 30, 255],
    });

    const nodes = screenPrivacyManager.sanitizeUiHierarchy([
      {
        id: 'login_pwd',
        resourceId: 'com.example:id/password_input',
        className: 'android.widget.EditText',
        isPassword: true,
        text: 'MonMotDePasseUltraSecret!99',
        contentDescription: 'Mot de passe utilisateur',
        bounds: { left: 15, top: 20, right: 140, bottom: 50 },
      },
      {
        id: 'pin_node',
        resourceId: 'com.example:id/pin_input',
        className: 'android.widget.EditText',
        isPassword: false,
        text: '951753',
        bounds: { left: 15, top: 65, right: 140, bottom: 95 },
      },
      {
        id: 'submit_btn',
        className: 'android.widget.Button',
        text: 'Se connecter',
        isClickable: true,
      },
    ]);

    assert.equal(nodes[0].text, '[MASQUÉ]');
    assert.equal(nodes[0].contentDescription, '[CHAMP MOT DE PASSE]');
    assert.equal(nodes[1].text, '[MASQUÉ]');
    assert.equal(nodes[2].text, 'Se connecter');

    const audit = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.portal',
      activeAppTitle: 'Portail',
      screenText: 'Connexion compte',
      uiHierarchy: [
        {
          id: 'login_pwd',
          resourceId: 'com.example:id/password_input',
          className: 'android.widget.EditText',
          isPassword: true,
          text: 'MonMotDePasseUltraSecret!99',
          bounds: { left: 15, top: 20, right: 140, bottom: 50 },
        },
      ],
      rawBase64: png,
      mimeType: 'image/png',
      width: 160,
      height: 160,
      isAccessibilityEnabled: true,
    });

    assert.equal(audit.passwordDetected, true);
    assert.equal(audit.pixelRedactionApplied, true);
    assert.ok(audit.sanitizedBase64, 'Expected redacted PNG');
    assert.ok(!audit.violations.some((v) => v.code === 'UNLOCALIZED_SENSITIVE_BLOCKED'));
    await assertBlackBox(audit.sanitizedBase64!, 60, 35, 'Password pixel region');

    // Unlocalized password node (missing bounds) MUST block raw image preview and remote transmission
    const unlocalizedAudit = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.portal',
      activeAppTitle: 'Portail',
      screenText: 'Connexion compte',
      uiHierarchy: [
        {
          id: 'pwd_no_bounds',
          className: 'android.widget.EditText',
          isPassword: true,
          text: 'SecretWithoutBounds!',
        },
      ],
      rawBase64: png,
      mimeType: 'image/png',
      width: 160,
      height: 160,
      isAccessibilityEnabled: true,
    });
    assert.equal(unlocalizedAudit.passwordDetected, true);
    assert.equal(unlocalizedAudit.unlocalizedSensitive, true);
    assert.equal(unlocalizedAudit.sanitizedBase64, undefined);
    assert.equal(unlocalizedAudit.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(unlocalizedAudit.transmissionAuth?.allowedPreview, false);
  });

  await test('2. OTP and 2FA verification codes are masked and protected from unmasked leak', async () => {
    const samples = [
      'Votre code de vérification SMS est 482910.',
      'Code OTP : 918273 (valable 5 minutes)',
      'Saisissez le code 2FA 604192 pour confirmer.',
      'Code PIN temporaire: 7391',
    ];
    for (const raw of samples) {
      const sanitized = screenPrivacyManager.sanitizeScreenText(raw);
      assert.ok(!/\b(482910|918273|604192|7391)\b/.test(sanitized), `OTP leaked in: ${sanitized}`);
      assert.ok(sanitized.includes('[OTP_MASQUÉ]'), `Missing [OTP_MASQUÉ] in: ${sanitized}`);
    }

    const png = await makeTestPng(160, 160);
    const localizedOtp = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.auth',
      activeAppTitle: 'Vérification SMS',
      screenText: 'Code OTP : 918273',
      ocrRegions: [{ text: 'Code OTP : 918273', bounds: { left: 10, top: 40, right: 150, bottom: 70 } }],
      rawBase64: png,
      mimeType: 'image/png',
      width: 160,
      height: 160,
      isAccessibilityEnabled: true,
    });
    assert.equal(localizedOtp.otpDetected, true);
    assert.equal(localizedOtp.pixelRedactionApplied, true);
    assert.ok(localizedOtp.sanitizedBase64);
    await assertBlackBox(localizedOtp.sanitizedBase64!, 80, 55, 'Localized OTP region');

    const unlocalizedOtp = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.auth',
      activeAppTitle: 'Vérification SMS',
      screenText: 'Code OTP : 918273',
      rawBase64: png,
      mimeType: 'image/png',
      width: 160,
      height: 160,
      isAccessibilityEnabled: true,
    });
    assert.equal(unlocalizedOtp.otpDetected, true);
    assert.equal(unlocalizedOtp.unlocalizedSensitive, true);
    assert.equal(unlocalizedOtp.sanitizedBase64, undefined);
    assert.equal(unlocalizedOtp.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(unlocalizedOtp.transmissionAuth?.allowedRemoteText, false);
    assert.equal(unlocalizedOtp.transmissionAuth?.allowedPreview, false);
  });

  await test('3. IBAN identifiers (spaced and compact) are masked and protected', async () => {
    const ibans = ['FR7630006000011234567890189', 'FR76 3000 6000 0112 3456 7890 189', 'DE89370400440532013000'];
    for (const iban of ibans) {
      const sanitized = screenPrivacyManager.sanitizeScreenText(`Bénéficiaire IBAN : ${iban}`);
      assert.ok(!sanitized.includes(iban), `IBAN leaked: ${sanitized}`);
      assert.ok(sanitized.includes('[IBAN_MASQUÉ]'), `Missing [IBAN_MASQUÉ]: ${sanitized}`);
    }

    const png = await makeTestPng(160, 160);
    const localizedIban = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.invoice',
      activeAppTitle: 'Facture',
      screenText: 'IBAN: FR76 3000 6000 0112 3456 7890 189',
      ocrRegions: [
        {
          text: 'IBAN: FR76 3000 6000 0112 3456 7890 189',
          bounds: { left: 10, top: 80, right: 150, bottom: 110 },
        },
      ],
      rawBase64: png,
      mimeType: 'image/png',
      width: 160,
      height: 160,
      isAccessibilityEnabled: true,
    });
    assert.equal(localizedIban.pixelRedactionApplied, true);
    assert.ok(localizedIban.sanitizedBase64);
    await assertBlackBox(localizedIban.sanitizedBase64!, 70, 95, 'Localized IBAN region');

    const unlocalizedIban = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.invoice',
      activeAppTitle: 'Facture',
      screenText: 'IBAN: DE89370400440532013000',
      rawBase64: png,
      mimeType: 'image/png',
      width: 160,
      height: 160,
      isAccessibilityEnabled: true,
    });
    assert.equal(unlocalizedIban.unlocalizedSensitive, true);
    assert.equal(unlocalizedIban.sanitizedBase64, undefined);
    assert.equal(unlocalizedIban.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(unlocalizedIban.transmissionAuth?.allowedPreview, false);
  });

  await test('4. Credit card numbers are scrubbed in text and hard-blocked from captures and previews', async () => {
    const cards = ['4532 1234 5678 9012', '5412-7512-3456-7890', '4532123456789012'];
    for (const card of cards) {
      const sanitized = screenPrivacyManager.sanitizeScreenText(`Paiement carte ${card}`);
      assert.ok(!sanitized.includes(card), `Card leaked in sanitized text: ${sanitized}`);
      assert.ok(sanitized.includes('[CARTE_BANCAIRE_MASQUÉE]'));
    }

    const png = await makeTestPng(120, 120);
    for (const card of cards) {
      const audit = await screenPrivacyManager.auditScreenCapture({
        activePackage: 'com.android.chrome',
        activeAppTitle: 'Checkout',
        screenText: `Carte : ${card}`,
        ocrRegions: [{ text: `Carte : ${card}`, bounds: { left: 10, top: 10, right: 110, bottom: 40 } }],
        rawBase64: png,
        mimeType: 'image/png',
        width: 120,
        height: 120,
        isAccessibilityEnabled: true,
      });
      assert.equal(audit.actionAllowed, false, `Credit card must hard-block capture (${card})`);
      assert.ok(audit.violations.some((v) => v.code === 'CREDIT_CARD_DETECTED'));
      assert.equal(audit.sanitizedBase64, undefined);
      assert.equal(audit.transmissionAuth?.allowedRemoteImage, false);
      assert.equal(audit.transmissionAuth?.allowedRemoteText, false);
      assert.equal(audit.transmissionAuth?.allowedPreview, false);
    }
  });

  await test('5. Insecure images are NEVER transmitted remotely even when allowRemoteAi is true', async () => {
    const png = await makeTestPng(120, 120);
    const dataUrl = `data:image/png;base64,${png}`;
    const originalFetch = globalThis.fetch;
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    const prevGoogleKey = process.env.GOOGLE_API_KEY;

    const outboundCalls: string[] = [];
    globalThis.fetch = (async (url: any) => {
      outboundCalls.push(String(url));
      throw new Error(`Security breach: attempted remote transmission to ${String(url)}`);
    }) as typeof fetch;

    // Ensure remote AI provider appears configured so only privacy guards stop transmission
    process.env.GEMINI_API_KEY = 'AIzaSyDummyPrivacyTestKey1234567890123456';

    const sid = `privacy_remote_block_${Date.now()}`;
    try {
      screenVisionService.startSession(sid, {
        userConsent: true,
        mode: 'manual',
        source: 'android_bridge',
        allowRemoteAi: true,
      });

      const insecureScenarios: Array<{ label: string; frame: Record<string, any> }> = [
        {
          label: 'FLAG_SECURE window',
          frame: {
            packageName: 'com.example.secure',
            appTitle: 'Coffret',
            ocrText: 'Écran sensible',
            isFlagSecure: true,
            imageBase64: dataUrl,
            mimeType: 'image/png',
            width: 120,
            height: 120,
            isAccessibilityEnabled: true,
          },
        },
        {
          label: 'Incognito tab',
          frame: {
            packageName: 'com.android.chrome',
            appTitle: 'Onglet de navigation privée',
            ocrText: 'Session privée',
            isIncognito: true,
            imageBase64: dataUrl,
            mimeType: 'image/png',
            width: 120,
            height: 120,
            isAccessibilityEnabled: true,
          },
        },
        {
          label: 'Banking app (Revolut)',
          frame: {
            packageName: 'com.revolut.revolut',
            appTitle: 'Revolut',
            ocrText: 'Solde disponible',
            imageBase64: dataUrl,
            mimeType: 'image/png',
            width: 120,
            height: 120,
            isAccessibilityEnabled: true,
          },
        },
        {
          label: 'Credit card visible',
          frame: {
            packageName: 'com.android.chrome',
            appTitle: 'Paiement',
            ocrText: 'Numéro de carte 4532 1234 5678 9012',
            imageBase64: dataUrl,
            mimeType: 'image/png',
            width: 120,
            height: 120,
            isAccessibilityEnabled: true,
          },
        },
        {
          label: 'Unlocalized OTP without bounding box',
          frame: {
            packageName: 'com.example.sms',
            appTitle: 'Messages',
            ocrText: 'Code de validation : 551029',
            imageBase64: dataUrl,
            mimeType: 'image/png',
            width: 120,
            height: 120,
            isAccessibilityEnabled: true,
          },
        },
        {
          label: 'Unlocalized IBAN without bounding box',
          frame: {
            packageName: 'com.example.mail',
            appTitle: 'Courriel',
            ocrText: 'IBAN FR7630006000011234567890189',
            imageBase64: dataUrl,
            mimeType: 'image/png',
            width: 120,
            height: 120,
            isAccessibilityEnabled: true,
          },
        },
        {
          label: 'Unmasked JPEG containing password field',
          frame: {
            packageName: 'com.example.login',
            appTitle: 'Connexion',
            ocrText: 'Mot de passe',
            uiHierarchy: [
              {
                id: 'pwd',
                isPassword: true,
                text: 'SecretPwd!123',
                bounds: { left: 10, top: 10, right: 100, bottom: 40 },
              },
            ],
            imageBase64: `data:image/jpeg;base64,${Buffer.from('unredacted-jpeg-fixture').toString('base64')}`,
            mimeType: 'image/jpeg',
            width: 120,
            height: 120,
            isAccessibilityEnabled: true,
          },
        },
        {
          label: 'Disabled AccessibilityService (unreliable active app)',
          frame: {
            packageName: 'com.example.notes',
            appTitle: 'Notes',
            ocrText: 'Contenu privé',
            imageBase64: dataUrl,
            mimeType: 'image/png',
            width: 120,
            height: 120,
            isAccessibilityEnabled: false,
          },
        },
      ];

      for (const scenario of insecureScenarios) {
        const res = await screenVisionService.analyzeQuestion(sid, {
          query: 'Décris ce qui est à l’écran',
          allowRemoteAi: true,
          frame: scenario.frame,
        });
        assert.equal(res.ok, true, `${scenario.label}: analyzeQuestion failed`);
        assert.notEqual(
          res.analysis?.analysisSource,
          'remote_ai',
          `${scenario.label}: remote AI MUST NOT run on insecure screen`,
        );
        assert.equal(
          res.state?.previewDataUrl,
          null,
          `${scenario.label}: unsecure preview MUST be cleared from session state`,
        );
      }

      assert.equal(
        outboundCalls.length,
        0,
        `Expected 0 outbound remote network requests for insecure images, got: ${outboundCalls.join(', ')}`,
      );
    } finally {
      screenVisionService.stopSession(sid);
      globalThis.fetch = originalFetch;
      if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGeminiKey;
      if (prevGoogleKey === undefined) delete process.env.GOOGLE_API_KEY;
      else process.env.GOOGLE_API_KEY = prevGoogleKey;
    }
  });

  await test('6. Client pixelRedactionApplied boolean is NEVER trusted on unverified JPEG or corner-tampered PNG', async () => {
    // Partially masked PNG: center is black, top-left corner inside region is bright red -> MUST re-mask or reject if corrupted
    const partiallyBlackPng = await makeTestPng(120, 120, [240, 240, 240, 255], {
      left: 25,
      top: 25,
      right: 95,
      bottom: 55,
      color: [0, 0, 0, 255],
    });
    const decoded = await decodePngToRgba(partiallyBlackPng);
    // Tamper top-left corner inside sensitive box (20,20..100,60) with unmasked pixel
    const tamperIdx = (20 * decoded.width + 20) * 4;
    decoded.rgba[tamperIdx] = 255;
    decoded.rgba[tamperIdx + 1] = 0;
    decoded.rgba[tamperIdx + 2] = 0;
    decoded.rgba[tamperIdx + 3] = 255;
    const tamperedPng = await encodeRgbaToPngBase64(decoded.width, decoded.height, decoded.rgba);

    const { verifyPngRegionsMasked } = await import('../src/lib/android/screen/screen-pixel-masker.js');
    const verified = await verifyPngRegionsMasked(tamperedPng, [
      { category: 'otp_code', bounds: { left: 20, top: 20, right: 100, bottom: 60 }, confidence: 0.9, source: 'ocr_line' },
    ]);
    assert.equal(verified, false, 'Corner-tampered PNG must fail Stage 4 verification');

    // Spoofed client flag with JPEG payload containing password MUST fail closed
    const spoofedJpegAudit = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.login',
      activeAppTitle: 'Connexion',
      screenText: 'Code OTP : 918273',
      ocrRegions: [{ text: 'Code OTP : 918273', bounds: { left: 10, top: 20, right: 110, bottom: 50 } }],
      rawBase64: Buffer.from('not-a-valid-png-jpeg').toString('base64'),
      mimeType: 'image/jpeg',
      width: 120,
      height: 120,
      isAccessibilityEnabled: true,
      pixelRedactionApplied: true,
    });
    assert.equal(spoofedJpegAudit.pixelRedactionApplied, false);
    assert.equal(spoofedJpegAudit.sanitizedBase64, undefined);
    assert.equal(spoofedJpegAudit.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(spoofedJpegAudit.transmissionAuth?.allowedPreview, false);
  });

  await test('7. Multiple sensitive secrets on one screen fail closed if any secret lacks bounding-box localization', async () => {
    const png = await makeTestPng(200, 200);
    const partialLocalization = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.vault',
      activeAppTitle: 'Notes techniques',
      screenText: 'Token 1: sk-abcdefghijklmnop123456\nToken 2: sk-zyxwvutsrqponmlk987654',
      ocrRegions: [
        {
          text: 'Token 1: sk-abcdefghijklmnop123456',
          bounds: { left: 10, top: 20, right: 190, bottom: 50 },
        },
      ],
      rawBase64: png,
      mimeType: 'image/png',
      width: 200,
      height: 200,
      isAccessibilityEnabled: true,
    });

    assert.equal(partialLocalization.unlocalizedSensitive, true);
    assert.equal(partialLocalization.sanitizedBase64, undefined);
    assert.equal(partialLocalization.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(partialLocalization.transmissionAuth?.allowedRemoteText, false);
    assert.equal(partialLocalization.transmissionAuth?.allowedPreview, false);
  });

  await test('8. Full pixel-by-pixel PNG verification rejects interior stripe tampering in >4096px boxes & out-of-bounds boxes', async () => {
    // 100x100 box = 10,000 pixels (>4096 previously subsampled)
    const maskedLargeBox = await makeTestPng(140, 140, [240, 240, 240, 255], {
      left: 20,
      top: 20,
      right: 120,
      bottom: 120,
      color: [0, 0, 0, 255],
    });
    const decoded = await decodePngToRgba(maskedLargeBox);
    // Leave a 2px unmasked interior horizontal stripe at y=57 (nowhere near 4 corners or 8-step grid)
    for (let x = 25; x < 115; x++) {
      const idx = (57 * decoded.width + x) * 4;
      decoded.rgba[idx] = 255;
      decoded.rgba[idx + 1] = 0;
      decoded.rgba[idx + 2] = 0;
      decoded.rgba[idx + 3] = 255;
    }
    const stripeTampered = await encodeRgbaToPngBase64(decoded.width, decoded.height, decoded.rgba);
    const { verifyPngRegionsMasked } = await import('../src/lib/android/screen/screen-pixel-masker.js');

    const stripeOk = await verifyPngRegionsMasked(stripeTampered, [
      { category: 'password_field', bounds: { left: 20, top: 20, right: 120, bottom: 120 }, confidence: 0.95, source: 'accessibility_node' },
    ]);
    assert.equal(stripeOk, false, 'Unmasked interior stripe inside >4096px region must fail Stage 4 verification');

    const oobOk = await verifyPngRegionsMasked(maskedLargeBox, [
      { category: 'otp_code', bounds: { left: 160, top: 20, right: 200, bottom: 50 }, confidence: 0.9, source: 'ocr_line' },
    ]);
    assert.equal(oobOk, false, 'Out-of-image bounds must fail Stage 4 verification');
  });

  await test('9. Spoofed PNG width/height metadata and unlocalized inline passwords fail closed', async () => {
    const realPng = await makeTestPng(160, 160);
    const spoofedDimsAudit = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.auth',
      activeAppTitle: 'Vérification',
      screenText: 'Code OTP : 918273',
      ocrRegions: [{ text: 'Code OTP : 918273', bounds: { left: 10, top: 20, right: 120, bottom: 50 } }],
      rawBase64: realPng,
      mimeType: 'image/png',
      width: 1080,
      height: 2400,
      isAccessibilityEnabled: true,
    });
    assert.equal(spoofedDimsAudit.unlocalizedSensitive, true);
    assert.equal(spoofedDimsAudit.sanitizedBase64, undefined);
    assert.equal(spoofedDimsAudit.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(spoofedDimsAudit.transmissionAuth?.allowedPreview, false);

    const inlinePasswordAudit = await screenPrivacyManager.auditScreenCapture({
      activePackage: 'com.example.notes',
      activeAppTitle: 'Notes',
      screenText: 'Mot de passe: SuperSecretInline99',
      rawBase64: realPng,
      mimeType: 'image/png',
      width: 160,
      height: 160,
      isAccessibilityEnabled: true,
    });
    assert.equal(inlinePasswordAudit.unlocalizedSensitive, true);
    assert.equal(inlinePasswordAudit.sanitizedBase64, undefined);
    assert.equal(inlinePasswordAudit.transmissionAuth?.allowedRemoteImage, false);
    assert.equal(inlinePasswordAudit.transmissionAuth?.allowedPreview, false);
  });

  console.log(`\nPrivacy summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal privacy test failure:', err);
  process.exit(1);
});
