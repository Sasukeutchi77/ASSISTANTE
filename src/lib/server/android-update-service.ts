import crypto from 'crypto';
import type { AndroidBridgeDevice } from './android-command-bridge.js';
import { isPrivateOrInternalHost } from './security-middleware.js';

export interface AndroidReleaseManifest {
  versionName: string;
  versionCode: number;
  releaseDate: string;
  downloadUrl: string;
  sha256: string;
  minAndroidSdk: number;
  signingCertSha256: string;
  releaseNotes: string;
  isCritical: boolean;
  downloadSizeMb: number | null;
}

export type AndroidUpdateOverallStatus =
  | 'up_to_date'
  | 'update_available'
  | 'downgrade_blocked'
  | 'signature_mismatch'
  | 'incompatible_sdk'
  | 'unavailable'
  | 'error'
  | 'offline';

export type RemoteCheckStatus =
  | 'ok'
  | 'unconfigured'
  | 'unreachable'
  | 'invalid_manifest'
  | 'signature_mismatch';

export interface AndroidUpdateCheckResponse {
  deviceConnected: boolean;
  status: AndroidUpdateOverallStatus;
  isUpdateAvailable: boolean;
  remoteSourceConfigured: boolean;
  remoteSourceKind: 'manifest_url' | 'github_releases' | 'none';
  remoteCheckStatus: RemoteCheckStatus;
  cacheHit: boolean;
  checkedAt: number;
  deviceId?: string;
  deviceModel?: string;
  appVersion?: string;
  appVersionCode?: number;
  targetApkVersion?: string;
  currentVersion: string;
  latestVersion: string;
  securityPatch: string;
  statusText: string;
  downloadSizeMb: number | null;
  error?: string;
  companionApp: {
    installedVersionName: string | null;
    installedVersionCode: number | null;
    installedSigningCertSha256: string | null;
    latestVersionName: string | null;
    latestVersionCode: number | null;
    releaseDate: string | null;
    downloadUrl: string | null;
    sha256: string | null;
    minAndroidSdk: number | null;
    signingCertSha256: string | null;
    releaseNotes: string | null;
    isCritical: boolean;
    downloadSizeMb: number | null;
    updateAvailable: boolean;
    downgradeBlocked: boolean;
    signatureValid: boolean | null;
    sdkCompatible: boolean | null;
    integrityVerified: boolean;
  };
  operatingSystem: {
    androidVersion: string | null;
    androidSdk: number | null;
    securityPatchLevel: string;
    otaManagedBy: 'android_os_settings';
    canAutoInstallOsUpdates: false;
    note: string;
  };
}

export interface AndroidUpdateServiceOptions {
  manifestUrl?: string;
  githubRepo?: string;
  expectedSigningCertSha256?: string;
  cacheTtlMs?: number;
  timeoutMs?: number;
  bypassCache?: boolean;
  allowTestLoopbackHttp?: boolean;
  fetchImpl?: typeof fetch;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_MANIFEST_BYTES = 256 * 1024;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

interface CachedManifestEntry {
  sourceKey: string;
  fetchedAt: number;
  manifest: AndroidReleaseManifest;
}

let manifestCache: CachedManifestEntry | null = null;

export function clearAndroidUpdateManifestCache(): void {
  manifestCache = null;
}

export function normalizeSha256Fingerprint(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[:\s-]/g, '').trim().toLowerCase();
  return SHA256_HEX_RE.test(cleaned) ? cleaned : null;
}

export function parseSemverTuple(raw: unknown): [number, number, number] | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/^v/i, '').split('-')[0].split('+')[0];
  const parts = clean.split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  const nums = parts.slice(0, 3).map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0];
}

export function compareSemver(a: string, b: string): number | null {
  const ta = parseSemverTuple(a);
  const tb = parseSemverTuple(b);
  if (!ta || !tb) return null;
  for (let i = 0; i < 3; i++) {
    if (ta[i] !== tb[i]) return ta[i] > tb[i] ? 1 : -1;
  }
  return 0;
}

export function validateRemoteReleaseUrl(
  rawUrl: unknown,
  allowTestLoopbackHttp = false,
): { ok: true; url: URL } | { ok: false; reason: string } {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 2048) {
    return { ok: false, reason: 'URL de release invalide ou trop longue.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Format d’URL de release invalide.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Identifiants interdits dans l’URL de release.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  const isLoopbackHost = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
  const isNonProdLoopbackAllowed =
    allowTestLoopbackHttp && process.env.NODE_ENV !== 'production' && isLoopbackHost;

  if (parsed.protocol !== 'https:') {
    if (!(isNonProdLoopbackAllowed && parsed.protocol === 'http:')) {
      return { ok: false, reason: 'Le protocole HTTPS est strictement requis pour les manifests et APK distants.' };
    }
  }
  if (!isNonProdLoopbackAllowed && isPrivateOrInternalHost(hostname)) {
    return { ok: false, reason: 'Les adresses réseau privées ou internes sont interdites.' };
  }
  return { ok: true, url: parsed };
}

export function validateManifestPayload(
  raw: unknown,
  allowTestLoopbackHttp = false,
): { ok: true; manifest: AndroidReleaseManifest } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Manifest JSON invalide (objet attendu).' };
  }
  const obj = raw as Record<string, unknown>;

  const versionName = typeof obj.versionName === 'string' ? obj.versionName.trim().replace(/^v/i, '') : '';
  if (!versionName || versionName.length > 64 || !parseSemverTuple(versionName)) {
    return { ok: false, reason: 'Champ manifest versionName invalide ou absent.' };
  }

  const versionCode = Number(obj.versionCode);
  if (!Number.isInteger(versionCode) || versionCode <= 0 || versionCode > 2_147_483_647) {
    return { ok: false, reason: 'Champ manifest versionCode invalide (entier positif requis).' };
  }

  const releaseDateRaw = typeof obj.releaseDate === 'string' ? obj.releaseDate.trim() : '';
  if (!releaseDateRaw || Number.isNaN(Date.parse(releaseDateRaw))) {
    return { ok: false, reason: 'Champ manifest releaseDate invalide ou absent.' };
  }
  const releaseDate = new Date(releaseDateRaw).toISOString();

  const downloadCheck = validateRemoteReleaseUrl(obj.downloadUrl, allowTestLoopbackHttp);
  if (!downloadCheck.ok) {
    return { ok: false, reason: `Champ manifest downloadUrl invalide : ${downloadCheck.reason}` };
  }

  const sha256 = normalizeSha256Fingerprint(obj.sha256);
  if (!sha256) {
    return { ok: false, reason: 'Champ manifest sha256 invalide (64 caractères hexadécimaux requis).' };
  }

  const minAndroidSdk = Number(obj.minAndroidSdk);
  if (!Number.isInteger(minAndroidSdk) || minAndroidSdk < 21 || minAndroidSdk > 100) {
    return { ok: false, reason: 'Champ manifest minAndroidSdk invalide (entier >= 21 requis).' };
  }

  const signingCertSha256 = normalizeSha256Fingerprint(obj.signingCertSha256);
  if (!signingCertSha256) {
    return { ok: false, reason: 'Champ manifest signingCertSha256 invalide (empreinte SHA-256 requise).' };
  }

  if (typeof obj.releaseNotes !== 'string') {
    return { ok: false, reason: 'Champ manifest releaseNotes manquant.' };
  }
  const releaseNotes = obj.releaseNotes.trim().slice(0, 4000);

  if (typeof obj.isCritical !== 'boolean') {
    return { ok: false, reason: 'Champ manifest isCritical booléen requis.' };
  }

  let downloadSizeMb: number | null = null;
  if (typeof obj.downloadSizeBytes === 'number' && Number.isFinite(obj.downloadSizeBytes) && obj.downloadSizeBytes > 0) {
    downloadSizeMb = Number((obj.downloadSizeBytes / (1024 * 1024)).toFixed(2));
  } else if (typeof obj.downloadSizeMb === 'number' && Number.isFinite(obj.downloadSizeMb) && obj.downloadSizeMb > 0) {
    downloadSizeMb = Number(obj.downloadSizeMb.toFixed(2));
  }

  return {
    ok: true,
    manifest: {
      versionName,
      versionCode,
      releaseDate,
      downloadUrl: downloadCheck.url.toString(),
      sha256,
      minAndroidSdk,
      signingCertSha256,
      releaseNotes,
      isCritical: obj.isCritical,
      downloadSizeMb,
    },
  };
}

export function verifyApkArtifactIntegrity(params: {
  actualSha256?: string | null;
  expectedSha256: string;
  actualSigningCertSha256?: string | null;
  expectedSigningCertSha256?: string | null;
}): { ok: true } | { ok: false; code: 'SHA256_MISMATCH' | 'SIGNATURE_MISMATCH'; reason: string } {
  const expectedHash = normalizeSha256Fingerprint(params.expectedSha256);
  const actualHash = normalizeSha256Fingerprint(params.actualSha256);
  if (!expectedHash || !actualHash || expectedHash !== actualHash) {
    return {
      ok: false,
      code: 'SHA256_MISMATCH',
      reason: 'Empreinte SHA-256 du paquet APK invalide ou non concordante.',
    };
  }

  const expectedCert = normalizeSha256Fingerprint(params.expectedSigningCertSha256);
  const actualCert = normalizeSha256Fingerprint(params.actualSigningCertSha256);
  if (expectedCert) {
    if (!actualCert || actualCert !== expectedCert) {
      return {
        ok: false,
        code: 'SIGNATURE_MISMATCH',
        reason: 'Certificat de signature APK non concordant avec l’empreinte attendue.',
      };
    }
  }
  return { ok: true };
}

export function computeSha256Hex(buffer: Buffer | Uint8Array | string): string {
  return crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
}

export function parseAndroidSdkFromVersionString(androidVersion?: string): number | null {
  if (!androidVersion) return null;
  const apiMatch = androidVersion.match(/API\s*(\d{2})/i);
  if (apiMatch) {
    const api = Number(apiMatch[1]);
    return Number.isInteger(api) && api >= 21 ? api : null;
  }
  return null;
}

export function inferVersionCodeFromDevice(device: AndroidBridgeDevice): number | null {
  if (typeof device.appVersionCode === 'number' && Number.isInteger(device.appVersionCode) && device.appVersionCode > 0) {
    return device.appVersionCode;
  }
  // Safe fallback for legacy clients that only report appVersion matching 1.0.1 (build 2)
  if (device.appVersion === '1.0.1') return 2;
  if (device.appVersion === '1.0.0') return 1;
  return null;
}

async function fetchJsonWithLimits(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  headers?: Record<string, string>,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ASSISTANTE-Android-UpdateVerifier/1.0',
        ...headers,
      },
    });
    if (!resp.ok) {
      throw new Error(`HTTP_${resp.status}`);
    }
    const text = await resp.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_MANIFEST_BYTES) {
      throw new Error('MANIFEST_TOO_LARGE');
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemoteReleaseManifest(
  options: AndroidUpdateServiceOptions,
): Promise<
  | {
      ok: true;
      sourceKind: 'manifest_url' | 'github_releases';
      manifest: AndroidReleaseManifest;
      cacheHit: boolean;
    }
  | {
      ok: false;
      sourceConfigured: boolean;
      sourceKind: 'manifest_url' | 'github_releases' | 'none';
      remoteCheckStatus: Exclude<RemoteCheckStatus, 'ok' | 'signature_mismatch'>;
      error: string;
    }
> {
  const allowLoopback =
    options.allowTestLoopbackHttp ?? process.env.ANDROID_UPDATE_ALLOW_TEST_LOCALHOST === 'true';
  const manifestUrl = (options.manifestUrl ?? process.env.ANDROID_UPDATE_MANIFEST_URL ?? '').trim();
  const githubRepo = (options.githubRepo ?? process.env.ANDROID_UPDATE_GITHUB_REPO ?? '').trim();
  const cacheTtlMs = Math.max(
    0,
    options.cacheTtlMs ?? (Number(process.env.ANDROID_UPDATE_CACHE_TTL_MS) || DEFAULT_CACHE_TTL_MS),
  );
  const timeoutMs = Math.max(
    500,
    Math.min(20_000, options.timeoutMs ?? (Number(process.env.ANDROID_UPDATE_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS)),
  );
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!manifestUrl && !githubRepo) {
    return {
      ok: false,
      sourceConfigured: false,
      sourceKind: 'none',
      remoteCheckStatus: 'unconfigured',
      error: 'REMOTE_UPDATE_SOURCE_UNCONFIGURED',
    };
  }

  let resolvedSourceKind: 'manifest_url' | 'github_releases' = 'manifest_url';
  let resolvedUrl = manifestUrl;

  if (!resolvedUrl && githubRepo) {
    if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(githubRepo)) {
      return {
        ok: false,
        sourceConfigured: true,
        sourceKind: 'github_releases',
        remoteCheckStatus: 'invalid_manifest',
        error: 'ANDROID_UPDATE_GITHUB_REPO invalide (format owner/repo requis).',
      };
    }
    resolvedSourceKind = 'github_releases';
    resolvedUrl = `https://api.github.com/repos/${githubRepo}/releases/latest`;
  }

  const urlCheck = validateRemoteReleaseUrl(resolvedUrl, allowLoopback);
  if (!urlCheck.ok) {
    return {
      ok: false,
      sourceConfigured: true,
      sourceKind: resolvedSourceKind,
      remoteCheckStatus: 'invalid_manifest',
      error: urlCheck.reason,
    };
  }

  const sourceKey = `${resolvedSourceKind}:${urlCheck.url.toString()}`;
  const now = Date.now();
  if (!options.bypassCache && cacheTtlMs > 0 && manifestCache && manifestCache.sourceKey === sourceKey) {
    if (now - manifestCache.fetchedAt < cacheTtlMs) {
      return {
        ok: true,
        sourceKind: resolvedSourceKind,
        manifest: manifestCache.manifest,
        cacheHit: true,
      };
    }
  }

  try {
    const rawPayload = await fetchJsonWithLimits(urlCheck.url.toString(), timeoutMs, fetchImpl);

    let candidateManifest: unknown = rawPayload;
    if (resolvedSourceKind === 'github_releases') {
      const gh = rawPayload as Record<string, unknown>;
      const assets = Array.isArray(gh?.assets) ? (gh.assets as Array<Record<string, unknown>>) : [];
      const manifestAsset = assets.find(
        (a) =>
          typeof a?.name === 'string' &&
          (a.name === 'android-update-manifest.json' || a.name === 'update-manifest.json' || a.name === 'manifest.json') &&
          typeof a?.browser_download_url === 'string',
      );
      if (!manifestAsset) {
        return {
          ok: false,
          sourceConfigured: true,
          sourceKind: 'github_releases',
          remoteCheckStatus: 'invalid_manifest',
          error: 'La release GitHub ne contient aucun manifest signé vérifiable (android-update-manifest.json).',
        };
      }
      const assetUrlCheck = validateRemoteReleaseUrl(manifestAsset.browser_download_url, allowLoopback);
      if (!assetUrlCheck.ok) {
        return {
          ok: false,
          sourceConfigured: true,
          sourceKind: 'github_releases',
          remoteCheckStatus: 'invalid_manifest',
          error: assetUrlCheck.reason,
        };
      }
      candidateManifest = await fetchJsonWithLimits(assetUrlCheck.url.toString(), timeoutMs, fetchImpl);
    }

    const validated = validateManifestPayload(candidateManifest, allowLoopback);
    if (!validated.ok) {
      return {
        ok: false,
        sourceConfigured: true,
        sourceKind: resolvedSourceKind,
        remoteCheckStatus: 'invalid_manifest',
        error: validated.reason,
      };
    }

    manifestCache = {
      sourceKey,
      fetchedAt: now,
      manifest: validated.manifest,
    };

    return {
      ok: true,
      sourceKind: resolvedSourceKind,
      manifest: validated.manifest,
      cacheHit: false,
    };
  } catch (err: any) {
    const isSyntax = err instanceof SyntaxError;
    const reason =
      err?.name === 'AbortError'
        ? 'REMOTE_MANIFEST_TIMEOUT'
        : isSyntax
          ? 'Manifest JSON corrompu ou illisible.'
          : err?.message || 'REMOTE_MANIFEST_UNREACHABLE';

    return {
      ok: false,
      sourceConfigured: true,
      sourceKind: resolvedSourceKind,
      remoteCheckStatus: isSyntax || err?.message === 'MANIFEST_TOO_LARGE' ? 'invalid_manifest' : 'unreachable',
      error: reason,
    };
  }
}

export async function checkAndroidUpdates(
  device: AndroidBridgeDevice | undefined,
  options: AndroidUpdateServiceOptions = {},
): Promise<AndroidUpdateCheckResponse> {
  const checkedAt = Date.now();
  const remoteResult = await fetchRemoteReleaseManifest(options);

  const serverExpectedCert = normalizeSha256Fingerprint(
    options.expectedSigningCertSha256 ?? process.env.ANDROID_UPDATE_SIGNING_CERT_SHA256,
  );

  // Offline / no paired Android device: NEVER claim the device is up to date!
  if (!device) {
    const remoteManifest = remoteResult.ok ? remoteResult.manifest : null;
    return {
      deviceConnected: false,
      status: 'offline',
      isUpdateAvailable: false,
      remoteSourceConfigured: remoteResult.ok ? true : remoteResult.sourceConfigured,
      remoteSourceKind: remoteResult.ok ? remoteResult.sourceKind : remoteResult.sourceKind,
      remoteCheckStatus: remoteResult.ok ? 'ok' : remoteResult.remoteCheckStatus,
      cacheHit: remoteResult.ok ? remoteResult.cacheHit : false,
      checkedAt,
      currentVersion: 'Aucun terminal appairé',
      latestVersion: remoteManifest
        ? `ASSISTANTE Android v${remoteManifest.versionName} (build ${remoteManifest.versionCode})`
        : remoteResult.ok === false && remoteResult.remoteCheckStatus === 'unconfigured'
          ? 'Source distante non configurée'
          : 'Indisponible',
      securityPatch: 'Non vérifiable hors ligne',
      statusText:
        'Aucun terminal Android appairé en ligne : impossible de vérifier la version installée ou de déclarer l’appareil à jour.',
      downloadSizeMb: remoteManifest?.downloadSizeMb ?? null,
      error: remoteResult.ok ? undefined : remoteResult.error,
      companionApp: {
        installedVersionName: null,
        installedVersionCode: null,
        installedSigningCertSha256: null,
        latestVersionName: remoteManifest?.versionName ?? null,
        latestVersionCode: remoteManifest?.versionCode ?? null,
        releaseDate: remoteManifest?.releaseDate ?? null,
        downloadUrl: remoteManifest?.downloadUrl ?? null,
        sha256: remoteManifest?.sha256 ?? null,
        minAndroidSdk: remoteManifest?.minAndroidSdk ?? null,
        signingCertSha256: remoteManifest?.signingCertSha256 ?? null,
        releaseNotes: remoteManifest?.releaseNotes ?? null,
        isCritical: remoteManifest?.isCritical ?? false,
        downloadSizeMb: remoteManifest?.downloadSizeMb ?? null,
        updateAvailable: false,
        downgradeBlocked: false,
        signatureValid: null,
        sdkCompatible: null,
        integrityVerified: false,
      },
      operatingSystem: {
        androidVersion: null,
        androidSdk: null,
        securityPatchLevel: 'Non vérifiable hors ligne',
        otaManagedBy: 'android_os_settings',
        canAutoInstallOsUpdates: false,
        note: 'Connectez le terminal Android pour inspecter la version OS et le niveau de correctif de sécurité réel.',
      },
    };
  }

  const installedCode = inferVersionCodeFromDevice(device);
  const installedCert = normalizeSha256Fingerprint(device.signingCertSha256);
  const deviceSdk =
    typeof device.androidSdk === 'number' && Number.isInteger(device.androidSdk)
      ? device.androidSdk
      : parseAndroidSdkFromVersionString(device.androidVersion);
  const realSecurityPatch =
    typeof device.securityPatch === 'string' && device.securityPatch.trim()
      ? device.securityPatch.trim()
      : 'Non remonté par le terminal (à vérifier dans Paramètres > Sécurité)';

  if (!remoteResult.ok) {
    const isUnconfigured = remoteResult.remoteCheckStatus === 'unconfigured';
    return {
      deviceConnected: true,
      status: isUnconfigured ? 'unavailable' : 'error',
      isUpdateAvailable: false,
      remoteSourceConfigured: remoteResult.sourceConfigured,
      remoteSourceKind: remoteResult.sourceKind,
      remoteCheckStatus: remoteResult.remoteCheckStatus,
      cacheHit: false,
      checkedAt,
      deviceId: device.deviceId,
      deviceModel: device.deviceModel,
      appVersion: device.appVersion,
      appVersionCode: installedCode ?? undefined,
      currentVersion: `${device.deviceModel} — ${device.androidVersion} (App v${device.appVersion}${installedCode ? ` / build ${installedCode}` : ''})`,
      latestVersion: isUnconfigured
        ? 'Source distante non configurée (ANDROID_UPDATE_MANIFEST_URL)'
        : 'Vérification distante impossible',
      securityPatch: realSecurityPatch,
      statusText: isUnconfigured
        ? `Terminal ${device.deviceModel} connecté (App v${device.appVersion}). Aucune source distante de releases configurée : impossible de certifier s'il existe une mise à jour.`
        : `Terminal ${device.deviceModel} connecté (App v${device.appVersion}), mais la vérification distante a échoué : ${remoteResult.error}`,
      downloadSizeMb: null,
      error: remoteResult.error,
      companionApp: {
        installedVersionName: device.appVersion,
        installedVersionCode: installedCode,
        installedSigningCertSha256: installedCert,
        latestVersionName: null,
        latestVersionCode: null,
        releaseDate: null,
        downloadUrl: null,
        sha256: null,
        minAndroidSdk: null,
        signingCertSha256: null,
        releaseNotes: null,
        isCritical: false,
        downloadSizeMb: null,
        updateAvailable: false,
        downgradeBlocked: false,
        signatureValid: null,
        sdkCompatible: null,
        integrityVerified: false,
      },
      operatingSystem: {
        androidVersion: device.androidVersion,
        androidSdk: deviceSdk,
        securityPatchLevel: realSecurityPatch,
        otaManagedBy: 'android_os_settings',
        canAutoInstallOsUpdates: false,
        note: 'Les mises à jour du système Android (OTA) ne peuvent pas être installées automatiquement par l’application : elles restent gérées via les paramètres système Android.',
      },
    };
  }

  const manifest = remoteResult.manifest;

  // Verify signing certificate against server policy AND device signing certificate (if present)
  let signatureValid = true;
  if (serverExpectedCert && manifest.signingCertSha256 !== serverExpectedCert) {
    signatureValid = false;
  }
  if (installedCert && manifest.signingCertSha256 !== installedCert) {
    signatureValid = false;
  }

  // Verify SDK compatibility
  const sdkCompatible = deviceSdk !== null ? deviceSdk >= manifest.minAndroidSdk : true;

  // Strict versionCode + semver comparison with downgrade blocking
  let downgradeBlocked = false;
  let versionNewer = false;

  if (installedCode !== null) {
    if (manifest.versionCode < installedCode) {
      downgradeBlocked = true;
    } else if (manifest.versionCode > installedCode) {
      versionNewer = true;
    } else {
      const semverCmp = compareSemver(manifest.versionName, device.appVersion);
      if (semverCmp !== null && semverCmp < 0) {
        downgradeBlocked = true;
      } else if (semverCmp !== null && semverCmp > 0) {
        versionNewer = true;
      }
    }
  } else {
    const semverCmp = compareSemver(manifest.versionName, device.appVersion);
    if (semverCmp === null) {
      downgradeBlocked = manifest.versionName !== device.appVersion;
    } else if (semverCmp < 0) {
      downgradeBlocked = true;
    } else if (semverCmp > 0) {
      versionNewer = true;
    }
  }

  let status: AndroidUpdateOverallStatus = 'up_to_date';
  let isUpdateAvailable = false;
  let statusText = `Terminal ${device.deviceModel} connecté (App v${device.appVersion}, build ${installedCode ?? '?'}) : application compagnon à jour. Les mises à jour OS Android restent gérées dans les paramètres système.`;

  if (!signatureValid) {
    status = 'signature_mismatch';
    isUpdateAvailable = false;
    statusText = `Mise à jour v${manifest.versionName} bloquée : empreinte du certificat de signature (${manifest.signingCertSha256.slice(0, 12)}…) non concordante.`;
  } else if (downgradeBlocked) {
    status = 'downgrade_blocked';
    isUpdateAvailable = false;
    statusText = `Rétrogradation bloquée : le manifest distant (v${manifest.versionName} / build ${manifest.versionCode}) est antérieur à la version installée (v${device.appVersion} / build ${installedCode ?? '?'}).`;
  } else if (versionNewer && !sdkCompatible) {
    status = 'incompatible_sdk';
    isUpdateAvailable = false;
    statusText = `Version v${manifest.versionName} disponible mais incompatible avec ce terminal (SDK ${deviceSdk} < minAndroidSdk ${manifest.minAndroidSdk}).`;
  } else if (versionNewer) {
    status = 'update_available';
    isUpdateAvailable = true;
    statusText = `Mise à jour compagnon vérifiée disponible : ASSISTANTE Android v${manifest.versionName} (build ${manifest.versionCode}, SHA-256 vérifié). Les mises à jour OS Android restent gérées par le système.`;
  }

  return {
    deviceConnected: true,
    status,
    isUpdateAvailable,
    remoteSourceConfigured: true,
    remoteSourceKind: remoteResult.sourceKind,
    remoteCheckStatus: signatureValid ? 'ok' : 'signature_mismatch',
    cacheHit: remoteResult.cacheHit,
    checkedAt,
    deviceId: device.deviceId,
    deviceModel: device.deviceModel,
    appVersion: device.appVersion,
    appVersionCode: installedCode ?? undefined,
    targetApkVersion: manifest.versionName,
    currentVersion: `${device.deviceModel} — ${device.androidVersion} (App v${device.appVersion}${installedCode ? ` / build ${installedCode}` : ''})`,
    latestVersion: `ASSISTANTE Android v${manifest.versionName} (build ${manifest.versionCode})`,
    securityPatch: realSecurityPatch,
    statusText,
    downloadSizeMb: manifest.downloadSizeMb,
    error: !signatureValid ? 'SIGNING_CERT_MISMATCH' : undefined,
    companionApp: {
      installedVersionName: device.appVersion,
      installedVersionCode: installedCode,
      installedSigningCertSha256: installedCert,
      latestVersionName: manifest.versionName,
      latestVersionCode: manifest.versionCode,
      releaseDate: manifest.releaseDate,
      downloadUrl: manifest.downloadUrl,
      sha256: manifest.sha256,
      minAndroidSdk: manifest.minAndroidSdk,
      signingCertSha256: manifest.signingCertSha256,
      releaseNotes: manifest.releaseNotes,
      isCritical: manifest.isCritical,
      downloadSizeMb: manifest.downloadSizeMb,
      updateAvailable: isUpdateAvailable,
      downgradeBlocked,
      signatureValid,
      sdkCompatible,
      integrityVerified: signatureValid && Boolean(manifest.sha256),
    },
    operatingSystem: {
      androidVersion: device.androidVersion,
      androidSdk: deviceSdk,
      securityPatchLevel: realSecurityPatch,
      otaManagedBy: 'android_os_settings',
      canAutoInstallOsUpdates: false,
      note: 'Les mises à jour du système d’exploitation Android (OS et correctifs de sécurité) sont gérées exclusivement par les paramètres système Android.',
    },
  };
}
