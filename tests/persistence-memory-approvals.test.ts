import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => {
        if (addr && typeof addr === 'object') resolve(addr.port);
        else reject(new Error('Failed to get free port'));
      });
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy in time`);
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.killed) return;
  const pid = child.pid;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        if (pid) process.kill(-pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 1500);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      if (pid) process.kill(-pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function startTestServer(params: {
  port: number;
  dataDir: string;
  apiKey: string;
  encryptionKey?: string;
}): Promise<{ child: ChildProcess; url: string }> {
  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const child = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      OPENJARVIS_DISABLE_VITE: 'true',
      PORT: String(params.port),
      OPENJARVIS_API_KEY: params.apiKey,
      OPENJARVIS_DATA_DIR: params.dataDir,
      OPENJARVIS_DATA_ENCRYPTION_KEY: params.encryptionKey || params.apiKey,
      OPENJARVIS_DEV_ALLOW_UNAUTH: 'false',
      OPENJARVIS_DEV_BROWSER_SESSION: 'false',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const url = `http://127.0.0.1:${params.port}`;
  await waitForHealth(url);
  return { child, url };
}

async function runTests() {
  const results: Array<{ name: string; ok: boolean; err?: string }> = [];
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openjarvis-persist-test-'));
  const dataDir = path.join(tmpRoot, 'data');
  const pairKey = 'pair-persist-test-openjarvis-key-2026';

  async function test(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`✅ [PASS] ${name}`);
    } catch (err: any) {
      results.push({ name, ok: false, err: err?.stack || err?.message || String(err) });
      console.error(`❌ [FAIL] ${name}:`, err);
    }
  }

  let serverChild: ChildProcess | null = null;
  let serverUrl = '';

  const boot = async (customDataDir = dataDir) => {
    const port = await getFreePort();
    const srv = await startTestServer({
      port,
      dataDir: customDataDir,
      apiKey: pairKey,
    });
    serverChild = srv.child;
    serverUrl = srv.url;
  };

  const restart = async (customDataDir = dataDir) => {
    if (serverChild) {
      await stopServer(serverChild);
      serverChild = null;
    }
    await boot(customDataDir);
  };

  try {
    await boot();

    await test('1. Persistance mémoire (/v1/memory/store, items, patch, delete, toggle) après redémarrage', async () => {
      const headersA = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'persist_alpha',
        'Content-Type': 'application/json',
      };

      const uniqueFact = `PersistedArchitectureFact_${Date.now()}`;
      const storeRes = await fetch(`${serverUrl}/v1/memory/store`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          content: `Fact durable : ${uniqueFact}`,
          category: 'PROJECT',
          source: 'Audit Phase 2',
        }),
      });
      assert.equal(storeRes.status, 201);
      const storedJson = await storeRes.json();
      assert.equal(storedJson.success, true);
      assert.equal(storedJson.deduplicated, false);
      const storedId = storedJson.id;

      const dupRes = await fetch(`${serverUrl}/v1/memory/store`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          content: `Fact durable : ${uniqueFact}`,
          category: 'PROJECT',
          source: 'Audit Phase 2 Retry',
        }),
      });
      assert.equal(dupRes.status, 200);
      const dupJson = await dupRes.json();
      assert.equal(dupJson.deduplicated, true);
      assert.equal(dupJson.id, storedId);

      const addRes = await fetch(`${serverUrl}/v1/memory/items`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ content: 'PreferenceTemporairePourPatch', category: 'PREFERENCE' }),
      });
      assert.equal(addRes.status, 201);
      const addedItem = await addRes.json();

      const patchRes = await fetch(`${serverUrl}/v1/memory/items/${addedItem.id}`, {
        method: 'PATCH',
        headers: headersA,
        body: JSON.stringify({ content: 'PreferenceModifieePersistante' }),
      });
      assert.equal(patchRes.status, 200);

      const tempDelRes = await fetch(`${serverUrl}/v1/memory/items`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ content: 'EntryToDeleteBeforeRestart', category: 'IMPORTANT_FACT' }),
      });
      const tempDelItem = await tempDelRes.json();
      const delRes = await fetch(`${serverUrl}/v1/memory/items/${tempDelItem.id}`, {
        method: 'DELETE',
        headers: headersA,
      });
      assert.equal(delRes.status, 200);

      await restart();

      const itemsAfter = await fetch(`${serverUrl}/v1/memory/items`, { headers: headersA });
      assert.equal(itemsAfter.status, 200);
      const itemsJson = await itemsAfter.json();
      assert.ok(itemsJson.memories.some((m: any) => m.id === storedId && m.content.includes(uniqueFact)));
      assert.ok(itemsJson.memories.some((m: any) => m.id === addedItem.id && m.content === 'PreferenceModifieePersistante'));
      assert.equal(itemsJson.memories.some((m: any) => m.id === tempDelItem.id), false);

      const searchAfter = await fetch(`${serverUrl}/v1/memory/search`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ query: uniqueFact, top_k: 5 }),
      });
      assert.equal(searchAfter.status, 200);
      const searchJson = await searchAfter.json();
      assert.ok(searchJson.results.some((r: any) => r.id === storedId && r.content.includes(uniqueFact)));
    });

    await test('2. Indexation batch (/v1/memory/index) persistée après redémarrage', async () => {
      const headersA = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'persist_alpha',
        'Content-Type': 'application/json',
      };
      const batchToken = `BatchIndexMarker_${Date.now()}`;
      const idxRes = await fetch(`${serverUrl}/v1/memory/index`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          path: 'docs/architecture-persist.md',
          items: [
            { content: `${batchToken} module noyau hybride Android`, category: 'PROJECT' },
            { content: `${batchToken} protocole ScreenVision sécurisé`, category: 'PROJECT' },
          ],
        }),
      });
      assert.equal(idxRes.status, 200);
      const idxJson = await idxRes.json();
      assert.ok(idxJson.chunks_indexed >= 2);

      await restart();

      const searchRes = await fetch(`${serverUrl}/v1/memory/search`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ query: batchToken, top_k: 5 }),
      });
      assert.equal(searchRes.status, 200);
      const searchJson = await searchRes.json();
      assert.equal(
        searchJson.results.filter((r: any) => String(r.content).includes(batchToken)).length,
        2,
      );
    });

    await test('3. Approbation sensible persistée après redémarrage + blocage de rejeu après approbation', async () => {
      const headersA = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'persist_approvals',
        'Content-Type': 'application/json',
      };

      await fetch(`${serverUrl}/api/user/security-code`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ code: '7391', enabled: true }),
      });
      await fetch(`${serverUrl}/api/android/device/register`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          deviceId: 'pixel_persist_1',
          deviceModel: 'Pixel 9 Pro',
          androidVersion: '15',
          appVersion: '1.0.1',
          capabilities: ['device_admin', 'unlock_device'],
        }),
      });

      const unlockReq = await fetch(`${serverUrl}/api/android/admin/unlock`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({}),
      });
      assert.equal(unlockReq.status, 403);
      const unlockJson = await unlockReq.json();
      const token = unlockJson.authorization?.token;
      assert.ok(token);

      await restart();

      await fetch(`${serverUrl}/api/android/device/register`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          deviceId: 'pixel_persist_1',
          deviceModel: 'Pixel 9 Pro',
          androidVersion: '15',
          appVersion: '1.0.1',
          capabilities: ['device_admin', 'unlock_device'],
        }),
      });

      const pendingAfter = await fetch(`${serverUrl}/v1/approvals/pending`, { headers: headersA });
      assert.equal(pendingAfter.status, 200);
      const pendingJson = await pendingAfter.json();
      assert.ok(pendingJson.actions.some((a: any) => a.id === token && a.status === 'pending'));

      const badPinRes = await fetch(`${serverUrl}/v1/approvals/${token}/approve`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ securityCode: '0000' }),
      });
      assert.equal(badPinRes.status, 403);

      const okRes = await fetch(`${serverUrl}/v1/approvals/${token}/approve`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ securityCode: '7391' }),
      });
      assert.equal(okRes.status, 202);
      const okJson = await okRes.json();
      assert.equal(okJson.status, 'approved');

      await restart();

      const replayAfterRestart = await fetch(`${serverUrl}/v1/approvals/${token}/approve`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ securityCode: '7391' }),
      });
      assert.equal(replayAfterRestart.status, 404);
      const replayJson = await replayAfterRestart.json();
      assert.equal(replayJson.replayBlocked, true);
      assert.equal(replayJson.previousStatus, 'approved');

      const pendingPost = await fetch(`${serverUrl}/v1/approvals/pending`, { headers: headersA });
      const pendingPostJson = await pendingPost.json();
      assert.equal(pendingPostJson.actions.some((a: any) => a.id === token), false);
      assert.ok(pendingPostJson.history.some((h: any) => h.id === token && h.status === 'approved'));
      assert.ok(pendingPostJson.auditLog.some((l: any) => String(l.detail).includes(token)));
    });

    await test('4. Refus et expiration d approbations persistés à travers un redémarrage', async () => {
      const headersA = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'persist_deny_expire',
        'Content-Type': 'application/json',
      };

      const reqDeny = await fetch(`${serverUrl}/api/android/admin/factory-reset`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({}),
      });
      const denyToken = (await reqDeny.json()).authorization?.token;
      assert.ok(denyToken);

      const denyRes = await fetch(`${serverUrl}/v1/approvals/${denyToken}/deny`, {
        method: 'POST',
        headers: headersA,
      });
      assert.equal(denyRes.status, 200);

      const reqExp = await fetch(`${serverUrl}/api/android/admin/unlock`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ expiresInMs: 120 }),
      });
      const expToken = (await reqExp.json()).authorization?.token;
      assert.ok(expToken);

      await new Promise((r) => setTimeout(r, 220));

      const expApproveRes = await fetch(`${serverUrl}/v1/approvals/${expToken}/approve`, {
        method: 'POST',
        headers: headersA,
      });
      assert.equal(expApproveRes.status, 410);
      const expApproveJson = await expApproveRes.json();
      assert.equal(expApproveJson.status, 'expired');

      await restart();

      const pendingAfter = await fetch(`${serverUrl}/v1/approvals/pending`, { headers: headersA });
      const pendingJson = await pendingAfter.json();
      assert.equal(pendingJson.count, 0);
      assert.ok(pendingJson.history.some((h: any) => h.id === denyToken && h.status === 'denied'));
      assert.ok(pendingJson.history.some((h: any) => h.id === expToken && h.status === 'expired'));

      const replayDenied = await fetch(`${serverUrl}/v1/approvals/${denyToken}/approve`, {
        method: 'POST',
        headers: headersA,
      });
      assert.equal(replayDenied.status, 404);
      const replayDeniedJson = await replayDenied.json();
      assert.equal(replayDeniedJson.replayBlocked, true);
      assert.equal(replayDeniedJson.previousStatus, 'denied');
    });

    await test('5. Isolement inter-session (mémoires et jetons d approbation cloisonnés sur disque)', async () => {
      const headersA = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'iso_session_a',
        'Content-Type': 'application/json',
      };
      const headersB = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'iso_session_b',
        'Content-Type': 'application/json',
      };

      const secretNote = `SecretNoteSessionA_${Date.now()}`;
      await fetch(`${serverUrl}/v1/memory/store`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ content: secretNote, category: 'IMPORTANT_FACT' }),
      });

      const pendingA = await fetch(`${serverUrl}/api/android/admin/factory-reset`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({}),
      });
      const tokenA = (await pendingA.json()).authorization?.token;
      assert.ok(tokenA);

      await restart();

      const searchB = await fetch(`${serverUrl}/v1/memory/search`, {
        method: 'POST',
        headers: headersB,
        body: JSON.stringify({ query: secretNote, top_k: 5 }),
      });
      const searchBJson = await searchB.json();
      assert.equal(searchBJson.results.some((r: any) => String(r.content).includes(secretNote)), false);

      const pendB = await fetch(`${serverUrl}/v1/approvals/pending`, { headers: headersB });
      const pendBJson = await pendB.json();
      assert.equal(pendBJson.actions.some((a: any) => a.id === tokenA), false);

      const crossApprove = await fetch(`${serverUrl}/v1/approvals/${tokenA}/approve`, {
        method: 'POST',
        headers: headersB,
      });
      assert.equal(crossApprove.status, 404);

      const crossDeny = await fetch(`${serverUrl}/v1/approvals/${tokenA}/deny`, {
        method: 'POST',
        headers: headersB,
      });
      assert.equal(crossDeny.status, 404);
    });

    await test('6. Masquage des secrets et chiffrement AES-256-GCM au repos sur disque', async () => {
      const headers = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'crypto_session',
        'Content-Type': 'application/json',
      };
      const leakedXai = 'xai-supersecretvalue1234567890abcdef';
      const plainPhrase = 'MotDePasseCoffretConfidentiel42';

      const storeRes = await fetch(`${serverUrl}/v1/memory/store`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          content: `${plainPhrase} avec cle ${leakedXai}`,
          category: 'USER_PROFILE',
          isEncrypted: true,
        }),
      });
      assert.equal(storeRes.status, 201);
      const storeJson = await storeRes.json();
      assert.equal(storeJson.item.isEncrypted, true);
      assert.equal(String(storeJson.item.content).includes(leakedXai), false);

      const sessionsDir = path.join(dataDir, 'sessions');
      const files = fs.readdirSync(sessionsDir);
      const combinedRaw = files.map((f) => fs.readFileSync(path.join(sessionsDir, f), 'utf8')).join('\n');
      assert.equal(combinedRaw.includes(leakedXai), false);
      assert.equal(combinedRaw.includes(plainPhrase), false);
      assert.equal(combinedRaw.includes('"alg": "aes-256-gcm"'), true);

      await restart();
      const afterItems = await fetch(`${serverUrl}/v1/memory/items`, { headers });
      const afterJson = await afterItems.json();
      const restored = afterJson.memories.find((m: any) => m.id === storeJson.id);
      assert.ok(restored);
      assert.equal(restored.isEncrypted, true);
      assert.ok(String(restored.content).includes(plainPhrase));
      assert.equal(String(restored.content).includes(leakedXai), false);
    });

    await test('7. Erreur explicite (500 PERSISTENCE_WRITE_FAILED) + rollback en cas d échec écriture disque', async () => {
      const blockerFile = path.join(tmpRoot, 'not-a-directory-blocker');
      fs.writeFileSync(blockerFile, 'readonly-blocker', 'utf8');

      await restart(blockerFile);

      const headers = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'broken_disk_session',
        'Content-Type': 'application/json',
      };

      const failStore = await fetch(`${serverUrl}/v1/memory/store`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content: 'MustNotReturnFakeSuccess', category: 'PROJECT' }),
      });
      assert.equal(failStore.status, 500);
      const failJson = await failStore.json();
      assert.equal(failJson.success, false);
      assert.equal(failJson.errorCode, 'PERSISTENCE_WRITE_FAILED');

      const checkItems = await fetch(`${serverUrl}/v1/memory/items`, { headers });
      const checkJson = await checkItems.json();
      assert.equal(
        checkJson.memories.some((m: any) => String(m.content).includes('MustNotReturnFakeSuccess')),
        false,
      );

      const failApproval = await fetch(`${serverUrl}/api/android/admin/factory-reset`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      assert.equal(failApproval.status, 500);
      const failApprovalJson = await failApproval.json();
      assert.equal(failApprovalJson.errorCode, 'PERSISTENCE_WRITE_FAILED');
    });

    await test('8. Persistance & masquage de secrets sur /api/memory/items après redémarrage', async () => {
      const legacyDataDir = path.join(tmpRoot, 'data-legacy-mem');
      await restart(legacyDataDir);

      const headers = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'legacy_mem_scope',
        'Content-Type': 'application/json',
      };
      const leakedSecret = 'xai-legacyendpointsecret1234567890abcd';
      const marker = `LegacyPersist_${Date.now()}`;

      const createRes = await fetch(`${serverUrl}/api/memory/items`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: `Note ${marker}`,
          content: `Fact ${marker} avec token ${leakedSecret}`,
          category: 'PREFERENCE',
        }),
      });
      assert.equal(createRes.status, 200);
      const createdJson = await createRes.json();
      assert.equal(createdJson.success, true);
      assert.equal(String(createdJson.item.content).includes(leakedSecret), false);
      const createdId = createdJson.item.id;

      await restart(legacyDataDir);

      const listAfterRestart = await fetch(`${serverUrl}/api/memory/items?query=${encodeURIComponent(marker)}`, {
        headers,
      });
      assert.equal(listAfterRestart.status, 200);
      const listJson = await listAfterRestart.json();
      assert.equal(listJson.items.some((m: any) => m.id === createdId), true);
      assert.equal(
        listJson.items.some((m: any) => String(m.content).includes(leakedSecret)),
        false,
      );

      const delRes = await fetch(`${serverUrl}/api/memory/items/${createdId}`, {
        method: 'DELETE',
        headers,
      });
      assert.equal(delRes.status, 200);

      await restart(legacyDataDir);

      const listAfterDel = await fetch(`${serverUrl}/api/memory/items?query=${encodeURIComponent(marker)}`, {
        headers,
      });
      const listAfterDelJson = await listAfterDel.json();
      assert.equal(listAfterDelJson.items.some((m: any) => m.id === createdId), false);
    });

    await test('9. Récupération sans crash sur fichier corrompu et rejet d altération AES-256-GCM', async () => {
      const corruptDir = path.join(tmpRoot, 'data-corrupt');
      await restart(corruptDir);

      const headers = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'corrupt_scope',
        'Content-Type': 'application/json',
      };
      const storeRes = await fetch(`${serverUrl}/v1/memory/store`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          content: 'SecretBankNoteToTamper',
          category: 'IMPORTANT_FACT',
          isEncrypted: true,
        }),
      });
      assert.equal(storeRes.status, 201);
      const created = await storeRes.json();

      // Tamper with encrypted ciphertext/tag on disk -> AES-GCM must reject decryption cleanly
      const sessionsDir = path.join(corruptDir, 'sessions');
      const sessionFile = path.join(sessionsDir, fs.readdirSync(sessionsDir)[0]);
      const parsed = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      const encItem = parsed.memories.find((m: any) => m.id === created.id);
      assert.ok(encItem?.content?.tag);
      encItem.content.tag = 'f'.repeat(32);
      fs.writeFileSync(sessionFile, JSON.stringify(parsed, null, 2), 'utf8');

      await restart(corruptDir);

      const afterTamper = await fetch(`${serverUrl}/v1/memory/items`, { headers });
      assert.equal(afterTamper.status, 200);
      const tamperJson = await afterTamper.json();
      const restoredTampered = tamperJson.memories.find((m: any) => m.id === created.id);
      assert.ok(restoredTampered);
      assert.equal(String(restoredTampered.content).includes('SecretBankNoteToTamper'), false);
      assert.ok(String(restoredTampered.content).includes('Contenu chiffré indisponible'));

      // Corrupt JSON syntax completely on disk -> server recovers safely without crash
      fs.writeFileSync(sessionFile, '{corrupt-truncated-json', 'utf8');
      await restart(corruptDir);

      const afterCorrupt = await fetch(`${serverUrl}/v1/memory/items`, { headers });
      assert.equal(afterCorrupt.status, 200);
      const corruptJson = await afterCorrupt.json();
      assert.equal(Array.isArray(corruptJson.memories), true);
    });

    await test('10. Écritures concurrentes parallèles sans perte de données ni fuite inter-session', async () => {
      const concDir = path.join(tmpRoot, 'data-concurrent');
      await restart(concDir);

      const headersA = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'conc_alpha',
        'Content-Type': 'application/json',
      };
      const headersB = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'conc_beta',
        'Content-Type': 'application/json',
      };

      const batchA = Array.from({ length: 6 }, (_, i) =>
        fetch(`${serverUrl}/v1/memory/store`, {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({ content: `ConcurrentAlpha_${i}_${Date.now()}`, category: 'PROJECT' }),
        }),
      );
      const batchB = Array.from({ length: 6 }, (_, i) =>
        fetch(`${serverUrl}/v1/memory/store`, {
          method: 'POST',
          headers: headersB,
          body: JSON.stringify({ content: `ConcurrentBeta_${i}_${Date.now()}`, category: 'HABIT' }),
        }),
      );

      const responses = await Promise.all([...batchA, ...batchB]);
      for (const r of responses) {
        assert.equal(r.status, 201);
      }

      await restart(concDir);

      const listA = await (await fetch(`${serverUrl}/v1/memory/items`, { headers: headersA })).json();
      const listB = await (await fetch(`${serverUrl}/v1/memory/items`, { headers: headersB })).json();

      for (let i = 0; i < 6; i++) {
        assert.ok(listA.memories.some((m: any) => String(m.content).includes(`ConcurrentAlpha_${i}_`)));
        assert.equal(listA.memories.some((m: any) => String(m.content).includes(`ConcurrentBeta_${i}_`)), false);
        assert.ok(listB.memories.some((m: any) => String(m.content).includes(`ConcurrentBeta_${i}_`)));
        assert.equal(listB.memories.some((m: any) => String(m.content).includes(`ConcurrentAlpha_${i}_`)), false);
      }
    });

    await test('11. Préservation du chiffrement disque lorsqu une écriture survient sans la clé de déchiffrement', async () => {
      const keyRotDir = path.join(tmpRoot, 'data-key-preserve');
      await restart(keyRotDir);

      const headers = {
        Authorization: `Bearer ${pairKey}`,
        'X-Session-Scope': 'preserve_cipher_scope',
        'Content-Type': 'application/json',
      };
      const secretPayload = 'DonneeTresSensiblePreservee9911';
      const createRes = await fetch(`${serverUrl}/v1/memory/store`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content: secretPayload, category: 'USER_PROFILE', isEncrypted: true }),
      });
      assert.equal(createRes.status, 201);
      const encId = (await createRes.json()).id;

      // Reboot with different encryption key, add another plain memory, then reboot with original key
      if (serverChild) {
        await stopServer(serverChild);
        serverChild = null;
      }
      const wrongKeySrv = await startTestServer({
        port: await getFreePort(),
        dataDir: keyRotDir,
        apiKey: pairKey,
        encryptionKey: 'temporary-rotated-wrong-encryption-key-9999',
      });
      serverChild = wrongKeySrv.child;
      serverUrl = wrongKeySrv.url;

      const unrelatedRes = await fetch(`${serverUrl}/v1/memory/store`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content: 'NoteAnnexeNonChiffree', category: 'PROJECT' }),
      });
      assert.equal(unrelatedRes.status, 201);

      // Reboot back with original encryption key -> original encrypted payload must still decrypt cleanly!
      await restart(keyRotDir);
      const finalItems = await (await fetch(`${serverUrl}/v1/memory/items`, { headers })).json();
      const restored = finalItems.memories.find((m: any) => m.id === encId);
      assert.ok(restored);
      assert.equal(restored.isEncrypted, true);
      assert.equal(restored.content, secretPayload);
    });
  } finally {
    if (serverChild) {
      await stopServer(serverChild);
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== RÉSUMÉ PERSISTANCE PHASE 2 : ${results.length - failed.length}/${results.length} réussi(s), ${failed.length} échec(s) ===`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
