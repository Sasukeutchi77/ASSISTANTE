/**
 * SCREEN PRIVACY MANAGER
 *
 * Strict Privacy & Security Guardian for Real-Time Screen Vision & Screen Context:
 * 1. Enforces FLAG_SECURE compliance (DRM, Banking, Incognito).
 * 2. Blocks capture on Banking, Crypto, 2FA Authenticator, and Password Vault apps
 *    (both explicit package registry and heuristic package/title/context detection).
 * 3. Identifies and masks Password / PIN / Credential fields inside UI node hierarchies.
 * 4. Blocks Credit Card numbers and masks IBANs, OTP/2FA verification codes, CVV/SSN, and API/crypto keys.
 * 5. Localizes sensitive regions onto image pixel coordinates, masks PNG pixels with opaque [0, 0, 0, 255],
 *    blocks unlocalized sensitive captures or unknown/disabled-accessibility apps from unmasked preview
 *    or remote AI transmission, and classifies sensitive screen interactions.
 */

import {
  OcrTextRegion,
  ScreenInteractionType,
  ScreenNode,
  ScreenPrivacyAuditResult,
  ScreenPrivacyViolation,
  ScreenVisionSource,
  SensitiveCategory,
  SensitiveRegionMatch,
} from './types.js';
import {
  authorizeScreenTransmission,
  base64ToUint8Array,
  isPngBytes,
  isReliableActiveApp,
  maskPngRegions,
  readPngDimensions,
  scaleBoundsToImage,
  verifyPngRegionsMasked,
} from './screen-pixel-masker.js';
import { redactSecrets } from '../../services/security-redactor.js';

export const PROTECTED_BANKING_PACKAGES: Record<string, string> = {
  'com.revolut.revolut': 'Revolut Banking & Crypto',
  'com.paypal.android.p2pmobile': 'PayPal Mobile',
  'fr.boursorama.android.smart': 'BoursoBank',
  'com.boursorama.android.clients': 'BoursoBank Clients',
  'com.bnpparibas.banque': 'BNP Paribas Mes Comptes',
  'com.bnpparibas.mescomptes': 'BNP Paribas Mes Comptes',
  'com.creditagricole.android': 'Crédit Agricole Ma Banque',
  'fr.creditagricole.androidapp': 'Crédit Agricole Ma Banque',
  'com.societegenerale.mobile.android': 'Société Générale App',
  'mobi.societegenerale.mobile.lappli': 'Société Générale SG',
  'com.ing.direct.android': 'ING Banking',
  'com.n26.android': 'N26 Mobile Bank',
  'de.number26.android': 'N26 Mobile Bank',
  'com.binance.dev': 'Binance Crypto Exchange',
  'com.coinbase.android': 'Coinbase Wallet & Trading',
  'com.crypto.android': 'Crypto.com App',
  'com.lydia': 'Lydia / Sumeria Paiements',
  'com.fortuneo.android': 'Fortuneo Banque',
  'com.caisseepargne.android.mobilebanking': 'Caisse d’Épargne Banque',
  'fr.caisseepargne.android.mobilebanking': 'Caisse d’Épargne Banque',
  'com.labanquepostale.mobile': 'La Banque Postale',
  'fr.labanquepostale.account': 'La Banque Postale',
  'com.cic_banque.android': 'CIC Mobile',
  'fr.cic_prod.bad': 'CIC Mobile',
  'com.cmb.android': 'Crédit Mutuel',
  'fr.banquepopulaire.cyberplus': 'Banque Populaire',
  'com.lcl.application.mobilecompte': 'LCL Mes Comptes',
  'com.transferwise.android': 'Wise Payments',
  'org.thoughtcrime.securesms': 'Signal (Private chat with FLAG_SECURE)',
  'org.torproject.torbrowser': 'Tor Browser (Incognito / Protected)',
  'com.google.android.apps.authenticator2': 'Google Authenticator (2FA)',
  'com.duosecurity.duomobile': 'Duo Security (2FA)',
  'com.authy.authy': 'Twilio Authy (2FA)',
  'com.azure.authenticator': 'Microsoft Authenticator (2FA)',
  'com.1password.android': '1Password Vault',
  'com.onepassword.android': '1Password Vault',
  'com.lastpass.lpandroid': 'LastPass Password Manager',
  'com.bitwarden.mobile': 'Bitwarden Password Vault',
  'com.x8bit.bitwarden': 'Bitwarden Password Vault',
  'com.dashlane': 'Dashlane Password Manager',
  'com.keepassdroid': 'KeePassDroid Vault',
  'com.ledger.live': 'Ledger Live Wallet',
  'io.metamask': 'MetaMask Wallet',
};

const SENSITIVE_PACKAGE_HINTS = [
  'bank',
  'banque',
  'mobilebanking',
  'cyberplus',
  'boursorama',
  'boursobank',
  'bnpparibas',
  'creditagricole',
  'societegenerale',
  'caisseepargne',
  'labanquepostale',
  'authenticator',
  'keepass',
  'bitwarden',
  '1password',
  'onepassword',
  'dashlane',
  'lastpass',
  'nordpass',
  'ledger',
  'metamask',
  'trustapp',
  'coinbase',
  'binance',
  'revolut',
  'paypal',
  'monzo',
  'wise',
];

const SENSITIVE_TITLE_BRANDS = [
  'revolut',
  'boursobank',
  'boursorama',
  'bnp paribas',
  'crédit agricole',
  'credit agricole',
  'société générale',
  'societe generale',
  'paypal',
  'n26',
  'fortuneo',
  "caisse d'épargne",
  'banque postale',
  'google authenticator',
  'microsoft authenticator',
  '1password',
  'bitwarden',
  'dashlane',
  'lastpass',
  'keepass',
  'ledger live',
  'metamask',
  'binance',
  'coinbase',
];

const SENSITIVE_BANKING_CONTEXT_WORDS = [
  'banque',
  'bank',
  'solde',
  'virement',
  'iban',
  'carte bancaire',
  'numéro de carte',
  'card number',
  'cvv',
  'cvc',
  'compte courant',
];

const SENSITIVE_KEYWORDS = [
  'mot de passe',
  'password',
  'code secret',
  'pin code',
  'code pin',
  'numéro de carte',
  'card number',
  'cvv',
  'cvc',
  'expiration date',
  "date d'expiration",
  'iban',
  'bic',
  'virement bancaire',
  'clé privée',
  'private key',
  'seed phrase',
  'recovery phrase',
  'phrase de récupération',
  'code de sécurité',
  'security code',
  'solde bancaire',
  'available balance',
  'carte bancaire',
  'credit card',
  'mastercard',
  'visa card',
  'authentification à deux facteurs',
  '2fa token',
  '3-d secure',
  '3d secure',
];

const SENSITIVE_ACTION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(payer|pay|paiement|payment|acheter|buy|commander|checkout|facturer|abonner)\b/i, reason: 'Action de paiement ou d’achat détectée.' },
  { pattern: /\b(virement|transfer|transf[ée]rer|wire|iban|sepa)\b/i, reason: 'Action de transfert financier détectée.' },
  { pattern: /\b(envoyer|send|publier|post|partager publiquement|r[ée]pondre [àa] tous)\b/i, reason: 'Envoi de message ou publication externe détectée.' },
  { pattern: /\b(supprimer|delete|effacer|erase|r[ée]initialiser|factory reset|wipe|format|d[ée]sinstaller|uninstall)\b/i, reason: 'Action destructive ou irréversible détectée.' },
  { pattern: /\b(mot de passe|password|code pin|pin|otp|2fa|code de v[ée]rification|cl[ée] secr[èe]te)\b/i, reason: 'Interaction liée à un secret ou code d’authentification.' },
  { pattern: /\b(confirmer la transaction|valider la commande|autoriser le pr[ée]l[èe]vement)\b/i, reason: 'Validation finale d’une opération sensible.' },
];

const REGEX_CREDIT_CARD =
  /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|3(?:0[0-5]|[68][0-9])[0-9]{11}|6(?:011|5[0-9]{2})[0-9]{12}|(?:\d{4}[ -]){3}\d{4})\b/;
const REGEX_IBAN = /\b[A-Z]{2}[0-9]{2}(?:[ -]?[0-9A-Z]{4}){3,7}(?:[ -]?[0-9A-Z]{1,4})?\b/i;
const REGEX_CRYPTO_KEY = /\b(0x[a-fA-F0-9]{40}|0x[a-fA-F0-9]{64}|[5KL][1-9A-HJ-NP-Za-km-z]{50,51})\b/;
const REGEX_OTP_CODE =
  /\b(code|otp|v[ée]rification|validation|2fa|mfa|confirmer|s[ée]curit[ée]|sms|pin)\b([^0-9\n]{0,24})\b([0-9]{4,8})\b/gi;
const REGEX_API_SECRET =
  /\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/;
const REGEX_JWT_OR_BEARER =
  /\b(bearer\s+[A-Za-z0-9._-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/i;
const REGEX_CVV = /\b(cvv|cvc|cryptogramme|code\s+de\s+s[ée]curit[ée])\b([^0-9\n]{0,16})\b(\d{3,4})\b/i;
const REGEX_SSN = /\b([12]\d{2}(?:0[1-9]|1[0-2])\d{2}\d{3}\d{3}(?:\s?\d{2})?|\d{3}-\d{2}-\d{4})\b/;
const REGEX_PASSWORD_LINE =
  /\b(mot de passe|password|passwd|code pin|passcode|phrase de r[ée]cup[ée]ration|seed phrase)\b/i;
const REGEX_INLINE_PASSWORD_SECRET =
  /(?:mot de passe|password|passwd|code pin|passcode)\s*[:=]\s*(?!\[MASQU)([^\s,;]{2,})/gi;

export class ScreenPrivacyManager {
  private static instance: ScreenPrivacyManager;

  private constructor() {}

  public static getInstance(): ScreenPrivacyManager {
    if (!ScreenPrivacyManager.instance) {
      ScreenPrivacyManager.instance = new ScreenPrivacyManager();
    }
    return ScreenPrivacyManager.instance;
  }

  public isSensitivePackageHint(pkg: string): boolean {
    if (!pkg) return false;
    return SENSITIVE_PACKAGE_HINTS.some(
      (hint) => pkg.includes(`.${hint}`) || pkg.includes(`${hint}.`) || pkg.endsWith(hint),
    );
  }

  public async auditScreenCapture(params: {
    activePackage?: string;
    activeAppTitle?: string;
    screenText?: string;
    uiHierarchy?: ScreenNode[];
    ocrRegions?: OcrTextRegion[];
    rawBase64?: string;
    mimeType?: string;
    width?: number;
    height?: number;
    displayWidth?: number;
    displayHeight?: number;
    isFlagSecureWindow?: boolean;
    isIncognitoTab?: boolean;
    isAccessibilityEnabled?: boolean;
    source?: ScreenVisionSource;
    pixelRedactionApplied?: boolean;
  }): Promise<ScreenPrivacyAuditResult> {
    const violations: ScreenPrivacyViolation[] = [];
    const sensitiveKeywordsFound: string[] = [];
    let flagSecureViolation = false;
    let bankingAppDetected = false;
    let passwordDetected = false;
    let otpDetected = false;
    let maskedRegionsCount = 0;

    const pkg = (params.activePackage || '').trim().toLowerCase();
    const appTitle = (params.activeAppTitle || '').toLowerCase();
    const sourceText = params.screenText || '';
    const hierarchyText = (params.uiHierarchy || [])
      .map((n) => `${n.text || ''} ${n.contentDescription || ''}`.trim())
      .filter(Boolean)
      .join('\n');
    const combinedText = [sourceText, hierarchyText].filter(Boolean).join('\n');
    const rawText = combinedText.toLowerCase();

    const activeAppReliable = isReliableActiveApp({
      packageName: params.activePackage,
      appTitle: params.activeAppTitle,
      isAccessibilityEnabled: params.isAccessibilityEnabled,
      source: params.source,
    });

    const buildBlockedResult = (reason: string): ScreenPrivacyAuditResult => {
      const partial: ScreenPrivacyAuditResult = {
        passed: false,
        flagSecureViolation,
        passwordDetected,
        bankingAppDetected,
        otpDetected,
        sensitiveKeywordsFound,
        maskedRegionsCount,
        actionAllowed: false,
        rejectionReason: reason,
        violations,
        sanitizedBase64: undefined,
        unlocalizedSensitive: false,
        activeAppReliable,
        pixelRedactionApplied: false,
        localAuditOnly: true,
        auditTimestamp: Date.now(),
      };
      partial.transmissionAuth = authorizeScreenTransmission({
        audit: partial,
        hasImage: Boolean(params.rawBase64),
        allowRemoteAiRequested: false,
      });
      return partial;
    };

    // 1. FLAG_SECURE or Incognito
    if (
      params.isFlagSecureWindow ||
      params.isIncognitoTab ||
      appTitle.includes('incognito') ||
      appTitle.includes('navigation privée') ||
      appTitle.includes('saisir le code pin') ||
      appTitle.includes('phrase de récupération')
    ) {
      flagSecureViolation = true;
      violations.push({
        code: 'FLAG_SECURE_VIOLATION',
        severity: 'block',
        description:
          'La fenêtre active applique FLAG_SECURE ou est en navigation privée. La capture et l’aperçu sont strictement bloqués.',
        target: params.activePackage || 'FLAG_SECURE',
      });
    }

    // 2. Banking, Crypto, 2FA & Password Managers (known registry + heuristics + title brands)
    for (const [bankPkg, bankName] of Object.entries(PROTECTED_BANKING_PACKAGES)) {
      const lowerBank = bankPkg.toLowerCase();
      if (pkg && (pkg === lowerBank || pkg.startsWith(`${lowerBank}.`) || pkg.includes(lowerBank))) {
        bankingAppDetected = true;
        violations.push({
          code: 'BANKING_APP_PROTECTED',
          severity: 'block',
          description: `L'application "${bankName}" (${bankPkg}) est protégée. Capture d'écran suspendue automatiquement.`,
          target: bankPkg,
        });
        break;
      }
    }

    if (!bankingAppDetected && (this.isSensitivePackageHint(pkg) || SENSITIVE_TITLE_BRANDS.some((b) => appTitle.includes(b)))) {
      bankingAppDetected = true;
      violations.push({
        code: 'BANKING_APP_PROTECTED',
        severity: 'block',
        description: `Application bancaire, crypto ou coffre-fort détectée par analyse heuristique (${params.activeAppTitle || params.activePackage}). Capture bloquée.`,
        target: params.activePackage || params.activeAppTitle || 'sensitive_app',
      });
    }

    // 3. Password / PIN nodes inside UI hierarchy
    if (params.uiHierarchy && params.uiHierarchy.length > 0) {
      for (const node of params.uiHierarchy) {
        if (this.isPasswordNode(node)) {
          passwordDetected = true;
          maskedRegionsCount++;
          violations.push({
            code: 'PASSWORD_FIELD_DETECTED',
            severity: 'mask',
            description: `Champ mot de passe/PIN détecté (${node.resourceId || node.className || node.id}). Valeur masquée.`,
            target: node.resourceId || node.id,
          });
        }
      }
    }

    // 4. Sensitive keywords
    for (const keyword of SENSITIVE_KEYWORDS) {
      if (rawText.includes(keyword) || appTitle.includes(keyword)) {
        sensitiveKeywordsFound.push(keyword);
      }
    }

    // 5. Credit Card (block), IBAN / OTP / Secrets / PII (mask & require pixel localization)
    const textWithoutIbans = combinedText.replace(new RegExp(REGEX_IBAN.source, 'gi'), '[IBAN_MASQUÉ]');
    if (REGEX_CREDIT_CARD.test(textWithoutIbans)) {
      violations.push({
        code: 'CREDIT_CARD_DETECTED',
        severity: 'block',
        description: 'Un numéro de carte bancaire a été détecté. L’image et le texte sont immédiatement écartés.',
      });
    }

    if (REGEX_IBAN.test(combinedText) || combinedText.includes('[IBAN_MASQUÉ]')) {
      maskedRegionsCount++;
      violations.push({
        code: 'IBAN_DETECTED',
        severity: 'mask',
        description: 'Un identifiant bancaire international (IBAN) a été détecté et masqué.',
      });
    }

    REGEX_OTP_CODE.lastIndex = 0;
    if (REGEX_OTP_CODE.test(combinedText) || combinedText.includes('[OTP_MASQUÉ]')) {
      otpDetected = true;
      maskedRegionsCount++;
      violations.push({
        code: 'OTP_CODE_DETECTED',
        severity: 'mask',
        description: 'Un code de vérification temporaire (OTP / 2FA) a été détecté et masqué.',
      });
    }

    if (
      REGEX_CRYPTO_KEY.test(combinedText) ||
      REGEX_API_SECRET.test(combinedText) ||
      REGEX_JWT_OR_BEARER.test(combinedText)
    ) {
      maskedRegionsCount++;
      violations.push({
        code: 'API_SECRET_DETECTED',
        severity: 'mask',
        description: 'Une clé secrète, cryptographique ou un jeton d’authentification a été détecté et masqué.',
      });
    }

    if (REGEX_CVV.test(combinedText) || REGEX_SSN.test(combinedText)) {
      maskedRegionsCount++;
      violations.push({
        code: 'PII_SENSITIVE_DETECTED',
        severity: 'mask',
        description: 'Une donnée personnelle sensible ou code de sécurité (CVV/identifiant) a été détecté.',
      });
    }

    // Unknown or unverified active app with banking context words -> hard block (catches unlisted banking apps)
    const bankingHits = SENSITIVE_BANKING_CONTEXT_WORDS.filter((w) => rawText.includes(w) || appTitle.includes(w)).length;
    if ((!activeAppReliable && bankingHits >= 2) || bankingHits >= 3 || (sensitiveKeywordsFound.length > 3 && bankingHits >= 1)) {
      bankingAppDetected = bankingAppDetected || bankingHits >= 2;
      violations.push({
        code: 'SENSITIVE_KEYWORD_DETECTED',
        severity: 'block',
        description: 'Contexte bancaire critique détecté sur l’écran (application non vérifiée ou indicateurs financiers multiples).',
      });
    }

    if (!activeAppReliable) {
      violations.push({
        code: 'UNKNOWN_APP_CAUTION',
        severity: 'warning',
        description:
          'Application active inconnue ou service d’accessibilité désactivé : l’envoi vers l’IA distante et l’aperçu non vérifié sont désactivés par prudence.',
        target: params.activePackage || 'unknown',
      });
    }

    const hasBlockingViolation =
      violations.some((v) => v.severity === 'block') || flagSecureViolation || bankingAppDetected;
    if (hasBlockingViolation) {
      const primaryBlocker = violations.find((v) => v.severity === 'block');
      return buildBlockedResult(
        primaryBlocker?.description || 'Capture d’écran bloquée pour des motifs de sécurité et de confidentialité.',
      );
    }

    const rawBytes = params.rawBase64 ? base64ToUint8Array(params.rawBase64) : null;
    const isValidPng = rawBytes ? isPngBytes(rawBytes) : false;
    const pngDims = isValidPng && rawBytes ? readPngDimensions(rawBytes) : null;
    const authoritativeWidth = pngDims ? pngDims.width : (params.width || 0);
    const authoritativeHeight = pngDims ? pngDims.height : (params.height || 0);

    const hasWidthSpoof = Boolean(
      pngDims && params.width && params.width > 0 && Math.abs(params.width - pngDims.width) > 2,
    );
    const hasHeightSpoof = Boolean(
      pngDims && params.height && params.height > 0 && Math.abs(params.height - pngDims.height) > 2,
    );
    const dimensionMismatch = hasWidthSpoof || hasHeightSpoof;
    if (dimensionMismatch) {
      violations.push({
        code: 'UNLOCALIZED_SENSITIVE_BLOCKED',
        severity: 'warning',
        description:
          'Les dimensions déclarées de la capture ne correspondent pas à l’image PNG réelle : coordonnées rejetées par prudence.',
      });
    }

    // Stage 2: Localize every sensitive element into authoritative image pixel coordinates
    const { localized, unlocalized } = this.localizeSensitiveRegions({
      combinedText,
      uiHierarchy: params.uiHierarchy || [],
      ocrRegions: params.ocrRegions || [],
      imageWidth: authoritativeWidth,
      imageHeight: authoritativeHeight,
      displayWidth: params.displayWidth || 0,
      displayHeight: params.displayHeight || 0,
    });
    const unlocalizedSensitive = unlocalized.length > 0 || (dimensionMismatch && (localized.length > 0 || maskedRegionsCount > 0 || passwordDetected || otpDetected));
    if (unlocalized.length > 0) {
      violations.push({
        code: 'UNLOCALIZED_SENSITIVE_BLOCKED',
        severity: 'warning',
        description: `Élément sensible détecté sans localisation visuelle exacte (${unlocalized.join(', ')}) : image originale bloquée.`,
      });
    }

    // Stage 3: Pixel redaction directly on PNG captures when localized sensitive regions exist
    let sanitizedBase64: string | undefined = params.rawBase64;
    let sanitizedMimeType: string | undefined = params.mimeType;
    let pixelRedactionApplied = false;

    const hasSensitiveVisualRegions = localized.length > 0 || maskedRegionsCount > 0 || passwordDetected || otpDetected;

    if (params.rawBase64) {
      if (isValidPng && !pngDims) {
        // Corrupt or invalid PNG IHDR dimensions -> fail closed
        sanitizedBase64 = undefined;
        pixelRedactionApplied = false;
        violations.push({
          code: 'UNVERIFIED_NON_PNG_SENSITIVE_BLOCKED',
          severity: 'warning',
          description: 'En-tête PNG invalide ou corrompu : image bloquée avant aperçu et envoi.',
        });
      } else if (!isValidPng && hasSensitiveVisualRegions) {
        // Non-PNG (e.g. JPEG/WebP): client boolean claims (`pixelRedactionApplied: true`) are NEVER trusted.
        // Fail closed whenever sensitive content is present and pixels cannot be verified server-side.
        sanitizedBase64 = undefined;
        pixelRedactionApplied = false;
        violations.push({
          code: 'UNVERIFIED_NON_PNG_SENSITIVE_BLOCKED',
          severity: 'warning',
          description:
            'Image non-PNG contenant des zones sensibles : le masquage pixel ne pouvant être vérifié côté serveur, la transmission et l’aperçu sont bloqués.',
        });
      } else if (!activeAppReliable || unlocalizedSensitive) {
        // Strict rule: never expose raw unmasked pixels when app is unknown/accessibility disabled or sensitive region is unlocalized
        sanitizedBase64 = undefined;
      } else if (localized.length > 0) {
        if (isValidPng) {
          const alreadyMaskedOnClient = await verifyPngRegionsMasked(params.rawBase64, localized);
          if (alreadyMaskedOnClient) {
            sanitizedBase64 = params.rawBase64;
            sanitizedMimeType = 'image/png';
            pixelRedactionApplied = true;
          } else {
            const maskRes = await maskPngRegions(params.rawBase64, localized);
            const verified =
              maskRes.success && maskRes.maskedBase64
                ? await verifyPngRegionsMasked(maskRes.maskedBase64, localized)
                : false;
            if (verified && maskRes.maskedBase64) {
              sanitizedBase64 = maskRes.maskedBase64;
              sanitizedMimeType = 'image/png';
              pixelRedactionApplied = true;
            } else {
              sanitizedBase64 = undefined;
              pixelRedactionApplied = false;
            }
          }
        } else {
          sanitizedBase64 = undefined;
          pixelRedactionApplied = false;
          violations.push({
            code: 'UNVERIFIED_NON_PNG_SENSITIVE_BLOCKED',
            severity: 'warning',
            description:
              'Image non-PNG contenant des zones sensibles : le masquage pixel ne pouvant être vérifié côté serveur, la transmission et l’aperçu sont bloqués.',
          });
        }
      } else if (hasSensitiveVisualRegions) {
        sanitizedBase64 = undefined;
        pixelRedactionApplied = false;
      }
    }

    const partialResult: ScreenPrivacyAuditResult = {
      passed: violations.length === 0,
      flagSecureViolation,
      passwordDetected,
      bankingAppDetected,
      otpDetected,
      sensitiveKeywordsFound,
      maskedRegionsCount: Math.max(maskedRegionsCount, localized.length),
      actionAllowed: true,
      violations,
      sanitizedBase64,
      sanitizedMimeType,
      detectedRegions: localized,
      unlocalizedSensitive,
      activeAppReliable,
      pixelRedactionApplied,
      localAuditOnly: true,
      auditTimestamp: Date.now(),
    };

    const auth = authorizeScreenTransmission({
      audit: partialResult,
      hasImage: Boolean(params.rawBase64),
      allowRemoteAiRequested: true,
    });
    partialResult.transmissionAuth = auth;
    if (!auth.allowedPreview && !auth.allowedRemoteImage) {
      partialResult.sanitizedBase64 = undefined;
    }

    return partialResult;
  }

  private hasOtpMatch(input: string): boolean {
    REGEX_OTP_CODE.lastIndex = 0;
    return REGEX_OTP_CODE.test(input);
  }

  public localizeSensitiveRegions(params: {
    combinedText: string;
    uiHierarchy: ScreenNode[];
    ocrRegions: OcrTextRegion[];
    imageWidth: number;
    imageHeight: number;
    displayWidth: number;
    displayHeight: number;
  }): { localized: SensitiveRegionMatch[]; unlocalized: SensitiveCategory[] } {
    const localized: SensitiveRegionMatch[] = [];
    const unlocalized = new Set<SensitiveCategory>();
    const coveredTokens: Array<{ category: SensitiveCategory; text: string }> = [];

    for (const node of params.uiHierarchy) {
      const nodeStr = [node.text || '', node.contentDescription || ''].join(' ').trim();
      const isPwd = this.isPasswordNode(node);
      const cats = this.detectCategoriesInText(nodeStr);
      if (!isPwd && cats.length === 0) continue;

      const scaled = scaleBoundsToImage(
        node.bounds,
        params.imageWidth,
        params.imageHeight,
        params.displayWidth,
        params.displayHeight,
      );
      const primaryCat: SensitiveCategory = isPwd ? 'password_field' : cats[0];
      if (scaled) {
        localized.push({
          category: primaryCat,
          label: node.resourceId || node.id,
          bounds: scaled,
          confidence: 0.95,
          source: 'accessibility_node',
        });
        for (const c of cats) coveredTokens.push({ category: c, text: nodeStr });
        if (isPwd) coveredTokens.push({ category: 'password_field', text: nodeStr });
      } else {
        unlocalized.add(primaryCat);
      }
    }

    for (const region of params.ocrRegions) {
      const cats = this.detectCategoriesInText(region.text);
      if (cats.length === 0) continue;

      const clamped = scaleBoundsToImage(
        region.bounds,
        params.imageWidth,
        params.imageHeight,
        params.imageWidth > 0 ? params.imageWidth : 0,
        params.imageHeight > 0 ? params.imageHeight : 0,
      );
      for (const cat of cats) {
        if (clamped) {
          localized.push({
            category: cat,
            label: cat,
            bounds: clamped,
            confidence: 0.9,
            source: region.source || 'ocr_line',
          });
          coveredTokens.push({ category: cat, text: region.text });
        } else {
          unlocalized.add(cat);
        }
      }
    }

    // Confidence coverage verification across combinedText
    const otpMatches = Array.from(params.combinedText.matchAll(new RegExp(REGEX_OTP_CODE.source, 'gi')));
    for (const m of otpMatches) {
      const digits = m[3] || '';
      const covered = coveredTokens.some(
        (t) => (t.category === 'otp_code' || t.category === 'password_field') && (!digits || t.text.includes(digits)),
      );
      if (!covered) unlocalized.add('otp_code');
    }
    if (params.combinedText.includes('[OTP_MASQUÉ]') && !coveredTokens.some((t) => t.category === 'otp_code')) {
      unlocalized.add('otp_code');
    }

    const ibanMatches = Array.from(params.combinedText.matchAll(new RegExp(REGEX_IBAN.source, 'gi')));
    for (const m of ibanMatches) {
      const norm = m[0].replace(/[\s-]/g, '');
      const covered = coveredTokens.some(
        (t) => t.category === 'iban' && t.text.replace(/[\s-]/g, '').includes(norm),
      );
      if (!covered) unlocalized.add('iban');
    }
    if (params.combinedText.includes('[IBAN_MASQUÉ]') && !coveredTokens.some((t) => t.category === 'iban')) {
      unlocalized.add('iban');
    }

    for (const regex of [REGEX_CRYPTO_KEY, REGEX_API_SECRET, REGEX_JWT_OR_BEARER]) {
      const globalFlags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
      const matches = Array.from(params.combinedText.matchAll(new RegExp(regex.source, globalFlags)));
      for (const m of matches) {
        if (m[0]) {
          const covered = coveredTokens.some((t) => t.category === 'api_secret' && t.text.includes(m[0]));
          if (!covered) unlocalized.add('api_secret');
        }
      }
    }

    const cvvMatches = Array.from(params.combinedText.matchAll(new RegExp(REGEX_CVV.source, 'gi')));
    for (const m of cvvMatches) {
      const digits = m[3] || '';
      const covered = coveredTokens.some(
        (t) => t.category === 'pii_sensitive' && (!digits || t.text.includes(digits)),
      );
      if (!covered) unlocalized.add('pii_sensitive');
    }

    const ssnMatches = Array.from(params.combinedText.matchAll(new RegExp(REGEX_SSN.source, 'g')));
    for (const m of ssnMatches) {
      if (m[0]) {
        const covered = coveredTokens.some((t) => t.category === 'pii_sensitive' && t.text.includes(m[0]));
        if (!covered) unlocalized.add('pii_sensitive');
      }
    }

    const inlinePwdMatches = Array.from(params.combinedText.matchAll(new RegExp(REGEX_INLINE_PASSWORD_SECRET.source, 'gi')));
    for (const m of inlinePwdMatches) {
      const secretVal = (m[1] || '').trim();
      if (secretVal) {
        const covered = coveredTokens.some(
          (t) => (t.category === 'password_field' || t.category === 'otp_code') && t.text.includes(secretVal),
        );
        if (!covered) unlocalized.add('password_field');
      }
    }

    return {
      localized,
      unlocalized: Array.from(unlocalized),
    };
  }

  private detectCategoriesInText(input: string): SensitiveCategory[] {
    if (!input || !input.trim()) return [];
    const cats: SensitiveCategory[] = [];
    const inputWithoutIbans = input.replace(new RegExp(REGEX_IBAN.source, 'gi'), '[IBAN_MASQUÉ]');
    if (REGEX_CREDIT_CARD.test(inputWithoutIbans)) cats.push('credit_card');
    if (REGEX_IBAN.test(input) || input.includes('[IBAN_MASQUÉ]')) cats.push('iban');
    if (this.hasOtpMatch(input) || input.includes('[OTP_MASQUÉ]')) cats.push('otp_code');
    if (REGEX_CRYPTO_KEY.test(input) || REGEX_API_SECRET.test(input) || REGEX_JWT_OR_BEARER.test(input)) {
      cats.push('api_secret');
    }
    if (REGEX_CVV.test(input) || REGEX_SSN.test(input)) cats.push('pii_sensitive');
    if (REGEX_PASSWORD_LINE.test(input)) cats.push('password_field');
    return Array.from(new Set(cats));
  }

  public isPasswordNode(node: ScreenNode): boolean {
    const cls = (node.className || '').toLowerCase();
    const resId = (node.resourceId || '').toLowerCase();
    return Boolean(
      node.isPassword ||
        cls.includes('password') ||
        resId.includes('password') ||
        resId.includes('passwd') ||
        resId.includes('pin_input') ||
        resId.includes('otp_input') ||
        resId.includes('pwd') ||
        resId.includes('cvv') ||
        resId.includes('passcode') ||
        resId.includes('code_secret'),
    );
  }

  public sanitizeScreenText(text: string): string {
    if (!text) return '';
    let sanitized = redactSecrets(text);
    sanitized = sanitized.replace(new RegExp(REGEX_IBAN.source, 'gi'), '[IBAN_MASQUÉ]');
    sanitized = sanitized.replace(new RegExp(REGEX_CREDIT_CARD.source, 'g'), '[CARTE_BANCAIRE_MASQUÉE]');
    sanitized = sanitized.replace(new RegExp(REGEX_CRYPTO_KEY.source, 'g'), '[CLÉ_CRYPTO_MASQUÉE]');
    sanitized = sanitized.replace(new RegExp(REGEX_API_SECRET.source, 'g'), '[CLÉ_API_MASQUÉE]');
    sanitized = sanitized.replace(new RegExp(REGEX_JWT_OR_BEARER.source, 'gi'), '[JETON_MASQUÉ]');
    sanitized = sanitized.replace(REGEX_OTP_CODE, '$1$2[OTP_MASQUÉ]');
    sanitized = sanitized.replace(new RegExp(REGEX_CVV.source, 'gi'), '$1$2[CVV_MASQUÉ]');
    sanitized = sanitized.replace(new RegExp(REGEX_SSN.source, 'g'), '[IDENTIFIANT_MASQUÉ]');
    return sanitized;
  }

  public sanitizeUiHierarchy(nodes: ScreenNode[] = []): ScreenNode[] {
    return nodes.slice(0, 100).map((node, index) => {
      const safeId = typeof node.id === 'string' && node.id.trim() ? node.id.trim().slice(0, 64) : `node_${index}`;
      if (this.isPasswordNode(node)) {
        return {
          ...node,
          id: safeId,
          isPassword: true,
          text: '[MASQUÉ]',
          contentDescription: '[CHAMP MOT DE PASSE]',
        };
      }
      return {
        ...node,
        id: safeId,
        text: typeof node.text === 'string' ? this.sanitizeScreenText(node.text).slice(0, 300) : undefined,
        contentDescription:
          typeof node.contentDescription === 'string'
            ? this.sanitizeScreenText(node.contentDescription).slice(0, 300)
            : undefined,
      };
    });
  }

  public classifySensitiveScreenAction(input: {
    actionType: ScreenInteractionType | string;
    target?: string;
    textValue?: string;
  }): { sensitive: boolean; reason?: string } {
    const combined = [input.actionType, input.target || '', input.textValue || ''].join(' ').trim();
    if (!combined) return { sensitive: false };
    for (const rule of SENSITIVE_ACTION_PATTERNS) {
      if (rule.pattern.test(combined)) {
        return { sensitive: true, reason: rule.reason };
      }
    }
    return { sensitive: false };
  }
}

export const screenPrivacyManager = ScreenPrivacyManager.getInstance();
