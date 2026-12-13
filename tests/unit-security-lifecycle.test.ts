import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  verifyJarvisApiKey,
  getConfiguredMasterKey,
  getKeyFingerprint,
  revokeApiKeyFingerprint,
  isOriginAllowed,
  createCorsMiddleware,
  requireJarvisAuth,
  issueUserSessionToken,
  verifySignedToken,
  revokeSessionToken,
  revokeSessionById,
  isSessionRevoked,
  getOrCreateSessionState,
  verifySessionSecurityCode,
  hashSecurityCode,
  createRateLimiter,
  validatePublicHttpUrl,
  evaluateSafeArithmetic,
} from '../src/lib/server/security-middleware';
import { AndroidCommandBridge } from '../src/lib/server/android-command-bridge';
import { redactSecrets, formatSafeErrorMessage } from '../src/lib/services/security-redactor';

let passed = 0;
let failed = 0;

function testCase(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  ✅ ${name}`);
    })
    .catch((err) => {
      failed += 1;
      console.error(`  ❌ ${name}:`, err instanceof Error ? err.message : err);
    });
}

function mockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: any = null;
  let ended = false;
  const res: any = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
      return res;
    },
    getHeader(k: string) {
      return headers[k.toLowerCase()];
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      ended = true;
      return res;
    },
    end() {
      ended = true;
      return res;
    },
  };
  return {
    res: res as Response,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    get headers() {
      return headers;
    },
    get ended() {
      return ended;
    },
  };
}

function mockReq(overrides: Partial<Request> & { headers?: Record<string, string> }): Request {
  const normalizedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(overrides.headers || {})) {
    normalizedHeaders[k.toLowerCase()] = v;
  }
  return {
    method: 'GET',
    path: '/api/memory/items',
    ip: '127.0.0.1',
    headers: normalizedHeaders,
    socket: { remoteAddress: '127.0.0.1' } as any,
    get(name: string) {
      return normalizedHeaders[name.toLowerCase()];
    },
    ...overrides,
    headers: normalizedHeaders,
  } as unknown as Request;
}

async function main() {
  console.log('=== OpenJarvis Unit Security & Command Lifecycle Tests ===');

  const prevNodeEnv = process.env.NODE_ENV;
  const prevApiKey = process.env.OPENJARVIS_API_KEY;
  const prevCors = process.env.CORS_ALLOWED_ORIGINS;
  const prevDevUnauth = process.env.OPENJARVIS_DEV_ALLOW_UNAUTH;

  try {
    // 1. API Key verification & fail-closed behavior in production
    await testCase('verifyJarvisApiKey fails closed in production when OPENJARVIS_API_KEY is unset', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.OPENJARVIS_API_KEY;
      assert.equal(getConfiguredMasterKey(), null);
      assert.equal(verifyJarvisApiKey('anything'), false);
      assert.equal(verifyJarvisApiKey(''), false);
      assert.equal(verifyJarvisApiKey(undefined), false);
    });

    await testCase('verifyJarvisApiKey enforces constant-time exact key match', () => {
      process.env.NODE_ENV = 'production';
      process.env.OPENJARVIS_API_KEY = 'jarvis_super_secret_prod_key_2026';
      assert.equal(verifyJarvisApiKey('Bearer jarvis_super_secret_prod_key_2026'), true);
      assert.equal(verifyJarvisApiKey('jarvis_super_secret_prod_key_2026'), true);
      assert.equal(verifyJarvisApiKey('Bearer wrong_key_value_2026'), false);
      assert.equal(verifyJarvisApiKey('jarvis_super_secret_prod_key_202'), false);
    });

    // 2. Centralized Auth Middleware (401, 403, public allowlist, session isolation)
    await testCase('requireJarvisAuth returns 401 when missing credentials on private /api route', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.OPENJARVIS_DEV_ALLOW_UNAUTH;
      const req = mockReq({ method: 'GET', path: '/api/memory/items' });
      const resWrap = mockRes();
      let nextCalled = false;
      requireJarvisAuth(req, resWrap.res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, false);
      assert.equal(resWrap.statusCode, 401);
    });

    await testCase('requireJarvisAuth returns 403 when invalid API key or forged session token is supplied', () => {
      process.env.OPENJARVIS_API_KEY = 'jarvis_test_master_key_1234567890';
      const reqBadKey = mockReq({
        method: 'POST',
        path: '/api/android/admin/lock',
        headers: { authorization: 'Bearer bogus_key' },
      });
      const resBadKey = mockRes();
      requireJarvisAuth(reqBadKey, resBadKey.res, () => {
        throw new Error('Should not call next on bad API key');
      });
      assert.equal(resBadKey.statusCode, 403);

      const reqForgedSess = mockReq({
        method: 'GET',
        path: '/v1/memory/items',
        headers: { 'x-jarvis-session': 'eyJzaWQiOiJhIn0.invalid_sig' },
      });
      const resForgedSess = mockRes();
      requireJarvisAuth(reqForgedSess, resForgedSess.res, () => {
        throw new Error('Should not call next on forged session token');
      });
      assert.equal(resForgedSess.statusCode, 403);
    });

    await testCase('requireJarvisAuth allows public health/auth/models routes and authenticates valid session token', () => {
      for (const pub of [
        { method: 'GET', path: '/api/health' },
        { method: 'GET', path: '/health' },
        { method: 'GET', path: '/api/auth/status' },
        { method: 'POST', path: '/api/auth/session' },
        { method: 'GET', path: '/v1/models' },
      ]) {
        const req = mockReq(pub);
        const resWrap = mockRes();
        let nextCalled = false;
        requireJarvisAuth(req, resWrap.res, () => {
          nextCalled = true;
        });
        assert.equal(nextCalled, true, `Public route ${pub.method} ${pub.path} should pass`);
      }

      const issued = issueUserSessionToken('sess_unit_alpha_01');
      const verified = verifySignedToken(issued.token, 'session');
      assert.equal(verified.valid, true);
      assert.equal(verified.payload?.sid, 'sess_unit_alpha_01');

      const reqAuthed = mockReq({
        method: 'GET',
        path: '/api/memory/items',
        headers: { 'x-jarvis-session': issued.token },
      });
      const resAuthed = mockRes();
      let authedNext = false;
      requireJarvisAuth(reqAuthed, resAuthed.res, () => {
        authedNext = true;
      });
      assert.equal(authedNext, true);
      assert.equal(reqAuthed.jarvisSession?.id, 'sess_unit_alpha_01');
    });

    await testCase('Expired and revoked session tokens and revoked API keys are rejected with 403', () => {
      // Expired session token
      const expired = issueUserSessionToken('sess_expired_unit', -5_000);
      const expCheck = verifySignedToken(expired.token, 'session');
      assert.equal(expCheck.valid, false);
      assert.equal(expCheck.expired, true);

      const reqExpired = mockReq({
        method: 'GET',
        path: '/api/memory/items',
        headers: { 'x-jarvis-session': expired.token },
      });
      const resExpired = mockRes();
      requireJarvisAuth(reqExpired, resExpired.res, () => {
        throw new Error('Expired token should not pass');
      });
      assert.equal(resExpired.statusCode, 403);
      assert.equal(resExpired.body?.expired, true);

      // Single token JTI revocation & session-wide revocation
      const tok1 = issueUserSessionToken('sess_revoke_unit_01');
      const tok2 = issueUserSessionToken('sess_revoke_unit_01');
      const revRes = revokeSessionToken(tok1.token, false);
      assert.equal(revRes.revoked, true);
      assert.equal(verifySignedToken(tok1.token, 'session').revoked, true);
      assert.equal(verifySignedToken(tok2.token, 'session').valid, true);

      const reqRevoked = mockReq({
        method: 'GET',
        path: '/api/memory/items',
        headers: { 'x-jarvis-session': tok1.token },
      });
      const resRevoked = mockRes();
      requireJarvisAuth(reqRevoked, resRevoked.res, () => {
        throw new Error('Revoked token should not pass');
      });
      assert.equal(resRevoked.statusCode, 403);
      assert.equal(resRevoked.body?.revoked, true);

      revokeSessionById('sess_revoke_unit_01');
      assert.equal(isSessionRevoked('sess_revoke_unit_01'), true);
      assert.equal(verifySignedToken(tok2.token, 'session').revoked, true);

      // Revoked API key fingerprint
      const revKey = 'jarvis_revoked_test_key_1234567890';
      process.env.OPENJARVIS_API_KEY = revKey;
      assert.equal(verifyJarvisApiKey(revKey), true);
      revokeApiKeyFingerprint(getKeyFingerprint(revKey));
      assert.equal(verifyJarvisApiKey(revKey), false);
    });

    // 3. CORS strictness
    await testCase('CORS blocks arbitrary untrusted origins and never allows wildcard with credentials', () => {
      process.env.NODE_ENV = 'production';
      process.env.CORS_ALLOWED_ORIGINS = 'https://jarvis.trusted.example,*';
      assert.equal(isOriginAllowed('https://jarvis.trusted.example', 'api.trusted.example'), true);
      assert.equal(isOriginAllowed('https://evil.attacker.example', 'api.trusted.example'), false);

      const cors = createCorsMiddleware();
      const reqEvil = mockReq({
        method: 'OPTIONS',
        path: '/api/memory/items',
        headers: { origin: 'https://evil.attacker.example', host: 'api.trusted.example' },
      });
      const resEvil = mockRes();
      cors(reqEvil, resEvil.res, () => {
        throw new Error('Evil origin should not reach next()');
      });
      assert.equal(resEvil.statusCode, 403);
      assert.equal(resEvil.headers['access-control-allow-origin'], undefined);
    });

    // 4. Salted PIN hashing + 5-attempt brute-force lockout + Rate limiter
    await testCase('Salted scrypt PIN verification and 5-attempt lockout protect session identity', () => {
      const s = getOrCreateSessionState(`sess_pin_${Date.now()}`);
      const h1 = hashSecurityCode('4920', s.securityCodeSalt);
      const h2 = hashSecurityCode('4920', 'another_salt_hex');
      assert.notEqual(h1, h2);
      assert.equal(verifySessionSecurityCode(s, '4920').ok, true);

      for (let i = 0; i < 4; i++) {
        const res = verifySessionSecurityCode(s, '0000');
        assert.equal(res.ok, false);
        assert.notEqual(res.lockedOut, true);
      }
      const fifth = verifySessionSecurityCode(s, '0000');
      assert.equal(fifth.ok, false);
      assert.equal(fifth.lockedOut, true);
      assert.ok((fifth.retryAfterSeconds || 0) > 0);
    });

    await testCase('createRateLimiter enforces HTTP 429 after maxRequests threshold', () => {
      const limiter = createRateLimiter({ name: 'unit_bucket', maxRequests: 2, windowMs: 10000 });
      const req = mockReq({ ip: '10.9.8.7' });
      for (let i = 0; i < 2; i++) {
        let passedNext = false;
        limiter(req, mockRes().res, () => {
          passedNext = true;
        });
        assert.equal(passedNext, true);
      }
      const blockedRes = mockRes();
      limiter(req, blockedRes.res, () => {
        throw new Error('Should have been rate limited');
      });
      assert.equal(blockedRes.statusCode, 429);
      assert.ok(blockedRes.headers['retry-after']);
    });

    // 5. AndroidCommandBridge real command lifecycle & cross-session isolation
    await testCase('AndroidCommandBridge enforces offline unsupported, requested->dispatched->executed, and PII redaction', () => {
      const sessionA = `sess_bridge_a_${Date.now()}`;
      const sessionB = `sess_bridge_b_${Date.now()}`;
      const deviceId = `pixel_unit_${Date.now()}`;

      // Offline -> unsupported
      const offlineCmd = AndroidCommandBridge.enqueueCommand({
        sessionId: sessionA,
        actionType: 'send_sms',
        params: { phoneNumber: '+33612345678', message: 'Code secret 9988' },
      });
      assert.equal(offlineCmd.status, 'unsupported');
      assert.equal(offlineCmd.errorCode, 'ANDROID_CLIENT_DISCONNECTED');
      assert.equal(offlineCmd.params.phoneNumber, '[REDACTED_PII]');
      assert.equal(offlineCmd.params.message, '[REDACTED_PII]');

      // Pair device in sessionA
      AndroidCommandBridge.registerDevice({
        deviceId,
        sessionId: sessionA,
        deviceModel: 'Pixel 9 Pro',
        capabilities: ['launch_app', 'send_sms'],
      });
      assert.equal(AndroidCommandBridge.isDeviceConnected(sessionA), true);
      assert.equal(AndroidCommandBridge.isDeviceConnected(sessionB), false);

      // Enqueue command -> requested
      const queued = AndroidCommandBridge.enqueueCommand({
        sessionId: sessionA,
        actionType: 'launch_app',
        requiredCapability: 'launch_app',
        params: { packageName: 'com.google.android.youtube' },
      });
      assert.equal(queued.status, 'requested');

      // Session B cannot poll or ack Session A commands
      assert.equal(AndroidCommandBridge.pollPendingCommands(sessionB).length, 0);
      assert.equal(
        AndroidCommandBridge.acknowledgeCommand(queued.id, sessionB, { status: 'executed' }),
        null,
      );

      // Session A polls -> transitions to dispatched
      const pendingA = AndroidCommandBridge.pollPendingCommands(sessionA, deviceId);
      assert.equal(pendingA.length, 1);
      assert.equal(pendingA[0].id, queued.id);
      assert.equal(pendingA[0].status, 'dispatched');

      // Session A acks -> transitions to executed
      const acked = AndroidCommandBridge.acknowledgeCommand(queued.id, sessionA, {
        status: 'executed',
        resultPayload: { launched: true },
      });
      assert.equal(acked?.status, 'executed');

      const fetched = AndroidCommandBridge.getCommand(queued.id, sessionA);
      assert.equal(fetched?.status, 'executed');

      // Session B must NOT hijack active deviceId owned by Session A
      assert.throws(
        () =>
          AndroidCommandBridge.registerDevice({
            deviceId,
            sessionId: sessionB,
            deviceModel: 'Attacker Device',
            capabilities: ['launch_app'],
          }),
        /DEVICE_OWNED_BY_OTHER_SESSION/,
      );

      // Session revocation cleans up owned devices so device is disconnected
      const removedCount = AndroidCommandBridge.unregisterSessionDevices(sessionA);
      assert.equal(removedCount, 1);
      assert.equal(AndroidCommandBridge.isDeviceConnected(sessionA), false);
    });

    // 6. Secret redactor & Input Validation (SSRF + Safe Arithmetic)
    await testCase('redactSecrets masks API tokens and Bearer credentials in error logs', () => {
      const sample = 'Upstream failed with Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9_abc and key gsk_testtoken12345678901234567890';
      const redacted = redactSecrets(sample);
      assert.equal(redacted.includes('gsk_testtoken'), false);
      assert.equal(redacted.includes('eyJhbGciOiJIUzI1'), false);
      assert.ok(redacted.includes('[REDACTED]'));
      const safeErr = formatSafeErrorMessage(new Error('Gemini key AIzaSyDummyTestKey123456789012345678901 rejected'));
      assert.equal(safeErr.includes('AIzaSyDummyTestKey'), false);
    });

    await testCase('validatePublicHttpUrl blocks SSRF/private hosts & javascript URLs; evaluateSafeArithmetic rejects code injection', () => {
      assert.equal(validatePublicHttpUrl('https://example.com/docs').ok, true);
      assert.equal(validatePublicHttpUrl('javascript:alert(1)').ok, false);
      assert.equal(validatePublicHttpUrl('http://127.0.0.1:3000/api/health').ok, false);
      assert.equal(validatePublicHttpUrl('http://169.254.169.254/latest/meta-data').ok, false);
      assert.equal(validatePublicHttpUrl('http://192.168.1.10:8080').ok, false);

      assert.equal(evaluateSafeArithmetic('(12 + 8) * 3 / 2'), 30);
      assert.equal(evaluateSafeArithmetic('((12 + 8) * 3) / 2 - 5'), 25);
      assert.throws(() => evaluateSafeArithmetic('process.exit(1)'));
      assert.throws(() => evaluateSafeArithmetic('Math.random()'));
    });
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevApiKey === undefined) delete process.env.OPENJARVIS_API_KEY;
    else process.env.OPENJARVIS_API_KEY = prevApiKey;
    if (prevCors === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
    else process.env.CORS_ALLOWED_ORIGINS = prevCors;
    if (prevDevUnauth === undefined) delete process.env.OPENJARVIS_DEV_ALLOW_UNAUTH;
    else process.env.OPENJARVIS_DEV_ALLOW_UNAUTH = prevDevUnauth;
  }

  console.log(`\nUnit summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal unit test error:', err);
  process.exit(1);
});
