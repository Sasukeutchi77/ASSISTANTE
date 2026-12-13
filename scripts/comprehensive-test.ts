import assert from 'node:assert/strict';
import http from 'node:http';

const PORT = Number(process.env.TEST_PORT || process.env.DEFAULT_APP_PORT || 3000);
const HOST = process.env.TEST_HOST || '127.0.0.1';

interface HttpResult {
  status: number;
  data: any;
  headers: http.IncomingHttpHeaders;
  raw: string;
}

async function request(
  path: string,
  options: { method?: string; body?: any; headers?: Record<string, string> } = {},
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const postData = options.body !== undefined ? JSON.stringify(options.body) : null;
    const headers: Record<string, string> = {
      ...(postData ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    };
    if (postData) {
      headers['Content-Length'] = String(Buffer.byteLength(postData));
    }

    const req = http.request(
      {
        hostname: HOST,
        port: PORT,
        path,
        method: options.method || 'GET',
        headers,
        timeout: 15000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            const data = raw ? JSON.parse(raw) : null;
            resolve({ status: res.statusCode || 500, data, headers: res.headers, raw });
          } catch {
            resolve({ status: res.statusCode || 500, data: raw, headers: res.headers, raw });
          }
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Timeout calling ${options.method || 'GET'} ${path}`));
    });
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

async function requestRaw(
  path: string,
  options: { method?: string; rawBody: string; headers?: Record<string, string> },
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(options.rawBody)),
      ...(options.headers || {}),
    };
    const req = http.request(
      {
        hostname: HOST,
        port: PORT,
        path,
        method: options.method || 'POST',
        headers,
        timeout: 15000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            const data = raw ? JSON.parse(raw) : null;
            resolve({ status: res.statusCode || 500, data, headers: res.headers, raw });
          } catch {
            resolve({ status: res.statusCode || 500, data: raw, headers: res.headers, raw });
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout calling ${options.method || 'POST'} ${path}`));
    });
    req.on('error', reject);
    req.write(options.rawBody);
    req.end();
  });
}

async function acquireSessionHeaders(label: string): Promise<Record<string, string>> {
  const configuredKey = process.env.OPENJARVIS_API_KEY?.trim();
  if (configuredKey && configuredKey.length >= 16) {
    const res = await request('/api/auth/session', {
      method: 'POST',
      body: { apiKey: configuredKey },
    });
    assert.equal(res.status, 200, `[${label}] API key session exchange failed (${res.status})`);
    assert.ok(res.data?.sessionToken, `[${label}] Missing sessionToken`);
    return { 'X-Jarvis-Session': res.data.sessionToken };
  }

  // Dev browser bootstrap flow: fetch index.html and exchange signed dev bootstrap nonce
  const indexRes = await request('/', { method: 'GET', headers: { Accept: 'text/html' } });
  assert.equal(indexRes.status, 200, `[${label}] GET / failed with ${indexRes.status}`);
  const match = indexRes.raw.match(/<meta\s+name="jarvis-dev-bootstrap"\s+content="([^"]+)"/i);
  assert.ok(match?.[1], `[${label}] Dev bootstrap token missing from HTML`);

  const sessRes = await request('/api/auth/session', {
    method: 'POST',
    headers: { Origin: `http://${HOST}:${PORT}` },
    body: { bootstrapToken: match[1] },
  });
  assert.equal(
    sessRes.status,
    200,
    `[${label}] Dev bootstrap session exchange failed (${sessRes.status}): ${JSON.stringify(sessRes.data)}`,
  );
  assert.ok(sessRes.data?.sessionToken, `[${label}] Missing sessionToken`);
  return { 'X-Jarvis-Session': sessRes.data.sessionToken };
}

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

const results: CheckResult[] = [];

async function check(name: string, fn: () => Promise<string>) {
  try {
    const detail = await fn();
    results.push({ name, passed: true, detail });
    console.log(`  ✅ ${name} — ${detail}`);
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, detail: msg });
    console.error(`  ❌ ${name} — ${msg}`);
  }
}

async function runComprehensiveTests() {
  console.log('====================================================');
  console.log('🔒 JARVIS INTEGRATION & NEGATIVE SECURITY SUITE');
  console.log('====================================================\n');

  // Ensure server is reachable first
  const health = await request('/api/health');
  assert.equal(health.status, 200, `Server health check failed: ${health.status}`);

  const sessionA = await acquireSessionHeaders('SessionA');
  const sessionB = await acquireSessionHeaders('SessionB');

  // --- 1. NEGATIVE SECURITY & ACCESS CONTROL TESTS ---
  await check('AUTH: Public endpoints remain accessible', async () => {
    const authStatus = await request('/api/auth/status');
    const models = await request('/v1/models');
    assert.equal(authStatus.status, 200);
    assert.equal(authStatus.data?.authActive, true);
    assert.equal(models.status, 200);
    return 'health, auth/status, v1/models -> 200 OK';
  });

  await check('AUTH: Unauthenticated private /api and /v1 calls return 401', async () => {
    const r1 = await request('/api/memory/items');
    const r2 = await request('/api/android/admin/lock', { method: 'POST', body: {} });
    const r3 = await request('/v1/memory/items');
    const r4 = await request('/api/communications/messages');
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 401);
    assert.equal(r4.status, 401);
    return 'All 4 unauthenticated private routes rejected with 401';
  });

  await check('AUTH: Invalid API keys and forged session tokens return 403', async () => {
    const badKey = await request('/api/memory/items', {
      headers: { Authorization: 'Bearer invalid_secret_token_0000' },
    });
    const badSession = await request('/api/android/device/status', {
      headers: { 'X-Jarvis-Session': 'tampered.signature.value' },
    });
    assert.equal(badKey.status, 403);
    assert.equal(badSession.status, 403);
    return 'Invalid key -> 403, tampered session -> 403';
  });

  await check('CORS: Untrusted external origin is blocked with 403 and no ACAO header', async () => {
    const opt = await request('/api/memory/items', {
      method: 'OPTIONS',
      headers: { Origin: 'https://malicious-site.invalid' },
    });
    const get = await request('/api/health', {
      headers: { Origin: 'https://malicious-site.invalid' },
    });
    assert.equal(opt.status, 403);
    assert.equal(get.status, 403);
    assert.equal(opt.headers['access-control-allow-origin'], undefined);
    assert.equal(get.headers['access-control-allow-origin'], undefined);
    return 'Untrusted Origin blocked on OPTIONS & GET (403)';
  });

  await check('REVOCATION: POST /api/auth/revoke invalidates active session token (subsequent access -> 403)', async () => {
    const disposableSession = await acquireSessionHeaders('SessionRevoke');
    const before = await request('/api/memory/items', { headers: disposableSession });
    assert.equal(before.status, 200);

    const revRes = await request('/api/auth/revoke', {
      method: 'POST',
      headers: disposableSession,
      body: { revokeSession: true },
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data?.revoked, true);

    const after = await request('/api/memory/items', { headers: disposableSession });
    assert.equal(after.status, 403);
    assert.equal(after.data?.revoked, true);
    return 'Session token accepted (200), revoked, then rejected (403)';
  });

  await check('LIMITS & VALIDATION: Oversized payload -> 413, malformed JSON -> 400, SSRF URL -> 400', async () => {
    const oversized = await requestRaw('/api/memory/items', {
      headers: sessionA,
      rawBody: JSON.stringify({ content: 'A'.repeat(1_200_000), category: 'FACT' }),
    });
    assert.equal(oversized.status, 413);

    const badJson = await requestRaw('/api/memory/items', {
      headers: sessionA,
      rawBody: '{"content": broken_json',
    });
    assert.equal(badJson.status, 400);

    const ssrf = await request('/api/web/browse', {
      method: 'POST',
      headers: sessionA,
      body: { url: 'http://127.0.0.1:3000/api/health' },
    });
    assert.equal(ssrf.status, 400);

    const badVolume = await request('/api/android/hardware/volume', {
      method: 'POST',
      headers: sessionA,
      body: { volume: 'not-a-number' },
    });
    assert.equal(badVolume.status, 400);

    return '1.2MB body -> 413, malformed JSON -> 400, SSRF -> 400, invalid volume -> 400';
  });

  await check('SESSION ISOLATION: Session B cannot access Session A memories or devices', async () => {
    const marker = `secret_alpha_${Date.now()}`;
    const createRes = await request('/api/memory/items', {
      method: 'POST',
      headers: sessionA,
      body: { content: `Note privée ${marker}`, category: 'FACT' },
    });
    assert.equal(createRes.status, 200);
    const createdId = createRes.data?.item?.id;
    assert.ok(createdId);

    try {
      const searchA = await request(`/api/memory/items?query=${encodeURIComponent(marker)}`, {
        headers: sessionA,
      });
      const searchB = await request(`/api/memory/items?query=${encodeURIComponent(marker)}`, {
        headers: sessionB,
      });
      assert.equal(searchA.status, 200);
      assert.equal(searchB.status, 200);
      assert.ok((searchA.data?.items || []).some((m: any) => m.id === createdId));
      assert.equal((searchB.data?.items || []).some((m: any) => m.id === createdId), false);
    } finally {
      await request(`/api/memory/items/${createdId}`, { method: 'DELETE', headers: sessionA });
    }
    return 'Cross-session memory isolation verified';
  });

  await check('IDENTITY LOCKOUT: 5 failed security PIN attempts trigger lockout (429)', async () => {
    let lockedOut = false;
    for (let i = 0; i < 6; i++) {
      const attempt = await request('/api/user/verify-identity', {
        method: 'POST',
        headers: sessionB,
        body: { code: `wrong_${i}` },
      });
      if (attempt.status === 429) {
        lockedOut = true;
        break;
      }
      assert.equal(attempt.status, 403);
    }
    assert.equal(lockedOut, true, 'Expected 429 lockout after repeated failed PIN attempts');
    return 'PIN brute-force locked out cleanly (403 -> 429)';
  });

  // --- 2. ANDROID REAL COMMAND BRIDGE LIFECYCLE ---
  const testDeviceId = `integ_android_${Date.now()}`;
  try {
    await check('ANDROID: Offline launch/permission returns honest unsupported (never fake executed)', async () => {
      const launchOffline = await request('/api/android/launch-app', {
        method: 'POST',
        headers: sessionA,
        body: { packageName: 'com.google.android.youtube', appName: 'YouTube' },
      });
      const permOffline = await request('/api/android/permissions/request', {
        method: 'POST',
        headers: sessionA,
        body: { type: 'camera' },
      });
      assert.equal(launchOffline.status, 503);
      assert.equal(launchOffline.data?.success, false);
      assert.equal(launchOffline.data?.executionStatus, 'unsupported');
      assert.equal(launchOffline.data?.deviceConnected, false);

      assert.equal(permOffline.status, 200);
      assert.equal(permOffline.data?.granted, false);
      assert.equal(permOffline.data?.executionStatus, 'unsupported');
      return 'Offline Android commands honestly returned unsupported (503 / granted:false)';
    });

    await check('ANDROID: Full paired lifecycle (register -> 202 requested -> poll dispatched -> ack executed)', async () => {
      const reg = await request('/api/android/device/register', {
        method: 'POST',
        headers: sessionA,
        body: {
          deviceId: testDeviceId,
          deviceModel: 'Pixel Integration Runner',
          androidVersion: '15',
          capabilities: ['app_launcher', 'launch_app', 'hardware_toggle', 'request_permission'],
          permissionsGranted: ['microphone'],
        },
      });
      assert.equal(reg.status, 200);
      assert.equal(reg.data?.success, true);

      // Session B must NOT see or hijack Session A's paired device
      const statusB = await request('/api/android/device/status', { headers: sessionB });
      assert.equal(statusB.status, 200);
      assert.equal(statusB.data?.deviceConnected, false);

      const hijackB = await request('/api/android/device/register', {
        method: 'POST',
        headers: sessionB,
        body: {
          deviceId: testDeviceId,
          deviceModel: 'Rogue Device',
          capabilities: ['launch_app'],
        },
      });
      assert.equal(hijackB.status, 403);

      // Enqueue command -> 202 requested
      const launch = await request('/api/android/launch-app', {
        method: 'POST',
        headers: sessionA,
        body: { packageName: 'com.google.android.youtube', appName: 'YouTube' },
      });
      assert.equal(launch.status, 202);
      assert.equal(launch.data?.executionStatus, 'requested');
      const commandId = launch.data?.commandId;
      assert.ok(commandId);

      // Native poll -> dispatched
      const pending = await request(`/api/android/commands/pending?deviceId=${encodeURIComponent(testDeviceId)}`, {
        headers: sessionA,
      });
      assert.equal(pending.status, 200);
      const polled = (pending.data?.commands || []).find((c: any) => c.id === commandId);
      assert.ok(polled, 'Queued command not delivered to native poll');
      assert.equal(polled.status, 'dispatched');

      // Acknowledge -> executed
      const ack = await request(`/api/android/commands/${commandId}/ack`, {
        method: 'POST',
        headers: sessionA,
        body: { status: 'executed', resultPayload: { launchedPackage: 'com.google.android.youtube' } },
      });
      assert.equal(ack.status, 200);
      assert.equal(ack.data?.command?.status, 'executed');

      // Query status -> verified executed
      const cmdRes = await request(`/api/android/commands/${commandId}`, { headers: sessionA });
      assert.equal(cmdRes.status, 200);
      assert.equal(cmdRes.data?.command?.status, 'executed');

      return `Command ${commandId} verified requested -> dispatched -> executed`;
    });

    await check('VALIDATION: Malformed Android bridge requests return 400', async () => {
      const badReg = await request('/api/android/device/register', {
        method: 'POST',
        headers: sessionA,
        body: {},
      });
      const badAck = await request('/api/android/commands/cmd_missing/ack', {
        method: 'POST',
        headers: sessionA,
        body: { status: 'bogus_status' },
      });
      assert.equal(badReg.status, 400);
      assert.equal(badAck.status, 400);
      return 'Invalid registration & ack rejected with 400';
    });
  } finally {
    await request('/api/android/device/unregister', {
      method: 'POST',
      headers: sessionA,
      body: { deviceId: testDeviceId },
    }).catch(() => {});
  }

  // --- 3. FUNCTIONAL SUBSYSTEMS (AUTHSESSION A) ---
  await check('WEATHER: Live current weather for Paris returns valid telemetry', async () => {
    const weatherRes = await request('/api/weather/current?city=Paris', { headers: sessionA });
    assert.equal(weatherRes.status, 200);
    const w = weatherRes.data?.weather;
    assert.ok(w && typeof w.temperature === 'number' && w.location?.city === 'Paris');
    return `${w.location.city}: ${w.temperature}°C, ${w.conditions?.description || 'OK'}`;
  });

  await check('COMMUNICATIONS & SCREEN & VOICE & DIAGNOSTICS: Authorized health checks', async () => {
    const [voice, comm, screen, vision, diag] = await Promise.all([
      request('/api/voice/status', { headers: sessionA }),
      request('/api/communications/notifications', { headers: sessionA }),
      request('/v1/screen/health', { headers: sessionA }),
      request('/v1/vision/health', { headers: sessionA }),
      request('/api/diagnostics/run', { method: 'POST', headers: sessionA }),
    ]);
    assert.equal(voice.status, 200);
    assert.equal(comm.status, 200);
    assert.equal(screen.status, 200);
    assert.equal(vision.status, 200);
    assert.equal(diag.status, 200);
    assert.ok(diag.data?.memory?.rssMb > 0);
    return `Voice/Comm/Screen/Vision/Diagnostics OK (RSS ${diag.data.memory.rssMb}MB)`;
  });

  await check('SECURITY ENGINE: Classify critical action & Emergency Stop (with cleanup reset)', async () => {
    const classify = await request('/api/security/classify-action', {
      method: 'POST',
      headers: sessionA,
      body: { action: 'Virement bancaire de 1000 euros vers compte international' },
    });
    assert.equal(classify.status, 200);
    assert.ok(
      classify.data?.classification?.level === 4 || classify.data?.classification?.tierName === 'CRITICAL',
    );

    try {
      const stopRes = await request('/api/security/emergency-stop', {
        method: 'POST',
        headers: sessionA,
        body: { reason: 'Integration Verification' },
      });
      assert.equal(stopRes.status, 200);
    } finally {
      const resetRes = await request('/api/security/emergency-stop/reset', {
        method: 'POST',
        headers: sessionA,
        body: { reason: 'Cleanup after test' },
      });
      assert.equal(resetRes.status, 200);
    }
    return 'Action classification level 4 + emergency-stop/reset verified';
  });

  await check('MEMORY: Save, query, and delete round-trip', async () => {
    const uniqueKey = `Espresso_${Date.now()}`;
    const save = await request('/api/memory/items', {
      method: 'POST',
      headers: sessionA,
      body: { content: `Double ${uniqueKey}`, category: 'PREFERENCE' },
    });
    assert.equal(save.status, 200);
    const id = save.data?.item?.id;
    assert.ok(id);

    try {
      const search = await request(`/api/memory/items?query=${encodeURIComponent(uniqueKey)}`, {
        headers: sessionA,
      });
      assert.equal(search.status, 200);
      assert.ok((search.data?.items || []).length >= 1);
    } finally {
      const del = await request(`/api/memory/items/${id}`, { method: 'DELETE', headers: sessionA });
      assert.equal(del.status, 200);
      assert.equal(del.data?.success, true);
    }
    return 'Memory create -> search -> delete verified';
  });

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.filter((r) => !r.passed).length;

  console.log('\n====================================================');
  console.log(`Integration summary: ${passedCount} passed, ${failedCount} failed`);
  console.log('====================================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runComprehensiveTests().catch((err) => {
  console.error('Fatal integration test failure:', err);
  process.exit(1);
});
