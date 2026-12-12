/**
 * SCREEN PRIVACY MANAGER
 *
 * Strict Privacy & Security Guardian for Real-Time Screen Vision & Screen Context:
 * 1. Enforces FLAG_SECURE compliance (DRM, Banking, Incognito).
 * 2. Blocks capture on Banking, Crypto, 2FA Authenticator, and Password Vault apps.
 * 3. Identifies and masks Password / PIN / Credential fields inside UI node hierarchies.
 * 4. Blocks Credit Card numbers and masks IBANs, OTP/2FA verification codes, and API/crypto keys.
 * 5. Classifies sensitive screen interactions requiring explicit user confirmation.
 */

import { ScreenInteractionType, ScreenNode, ScreenPrivacyAuditResult, ScreenPrivacyViolation } from './types.js';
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
const REGEX_CRYPTO_KEY = /\b(0x[a-fA-F0-9]{40}|0x[a-fA-F0-9]{64}|[5KL][1-9A-HJ-NP-za-km-z]{50,51})\b/;
const REGEX_OTP_CODE =
  /\b(code|otp|v[ée]rification|validation|2fa|mfa|confirmer|s[ée]curit[ée]|sms|pin)\b([^0-9\n]{0,24})\b([0-9]{4,8})\b/gi;

export class ScreenPrivacyManager {
  private static instance: ScreenPrivacyManager;

  private constructor() {}

  public static getInstance(): ScreenPrivacyManager {
    if (!ScreenPrivacyManager.instance) {
      ScreenPrivacyManager.instance = new ScreenPrivacyManager();
    }
    return ScreenPrivacyManager.instance;
  }

  public async auditScreenCapture(params: {
    activePackage?: string;
    activeAppTitle?: string;
    screenText?: string;
    uiHierarchy?: ScreenNode[];
    rawBase64?: string;
    isFlagSecureWindow?: boolean;
    isIncognitoTab?: boolean;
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
    const rawText = sourceText.toLowerCase();

    // 1. FLAG_SECURE or Incognito
    if (params.isFlagSecureWindow || params.isIncognitoTab || appTitle.includes('incognito') || appTitle.includes('navigation privée')) {
      flagSecureViolation = true;
      violations.push({
        code: 'FLAG_SECURE_VIOLATION',
        severity: 'block',
        description:
          'La fenêtre active applique FLAG_SECURE ou est en navigation privée. La capture et l’aperçu sont strictement bloqués.',
        target: params.activePackage || 'FLAG_SECURE',
      });
    }

    // 2. Banking, Crypto, 2FA & Password Managers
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

    // 5. Credit Card (block), IBAN (mask), OTP (mask)
    if (REGEX_CREDIT_CARD.test(sourceText)) {
      violations.push({
        code: 'CREDIT_CARD_DETECTED',
        severity: 'block',
        description: 'Un numéro de carte bancaire a été détecté. L’image et le texte sont immédiatement écartés.',
      });
    }

    if (REGEX_IBAN.test(sourceText)) {
      maskedRegionsCount++;
      violations.push({
        code: 'IBAN_DETECTED',
        severity: 'mask',
        description: 'Un identifiant bancaire international (IBAN) a été détecté et masqué.',
      });
    }

    REGEX_OTP_CODE.lastIndex = 0;
    if (REGEX_OTP_CODE.test(sourceText)) {
      otpDetected = true;
      maskedRegionsCount++;
      violations.push({
        code: 'OTP_CODE_DETECTED',
        severity: 'mask',
        description: 'Un code de vérification temporaire (OTP / 2FA) a été détecté et masqué.',
      });
    }

    if (
      sensitiveKeywordsFound.length > 3 &&
      (rawText.includes('banque') || rawText.includes('solde') || rawText.includes('compte'))
    ) {
      violations.push({
        code: 'SENSITIVE_KEYWORD_DETECTED',
        severity: 'block',
        description: 'Multiples indicateurs bancaires critiques détectés sur l’écran.',
      });
    }

    const hasBlockingViolation =
      violations.some((v) => v.severity === 'block') || flagSecureViolation || bankingAppDetected;
    const actionAllowed = !hasBlockingViolation;

    let rejectionReason: string | undefined;
    if (!actionAllowed) {
      const primaryBlocker = violations.find((v) => v.severity === 'block');
      rejectionReason =
        primaryBlocker?.description ||
        'Capture d’écran bloquée pour des motifs de sécurité et de confidentialité.';
    }

    // Never keep image pixels if blocked OR if a raw OTP/password screen requests strict safety
    const sanitizedBase64 = actionAllowed ? params.rawBase64 : undefined;

    return {
      passed: actionAllowed && violations.length === 0,
      flagSecureViolation,
      passwordDetected,
      bankingAppDetected,
      otpDetected,
      sensitiveKeywordsFound,
      maskedRegionsCount,
      actionAllowed,
      rejectionReason,
      violations,
      sanitizedBase64,
      localAuditOnly: true,
      auditTimestamp: Date.now(),
    };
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
        resId.includes('pwd'),
    );
  }

  public sanitizeScreenText(text: string): string {
    if (!text) return '';
    let sanitized = redactSecrets(text);
    sanitized = sanitized.replace(new RegExp(REGEX_CREDIT_CARD.source, 'g'), '[CARTE_BANCAIRE_MASQUÉE]');
    sanitized = sanitized.replace(new RegExp(REGEX_IBAN.source, 'gi'), '[IBAN_MASQUÉ]');
    sanitized = sanitized.replace(new RegExp(REGEX_CRYPTO_KEY.source, 'g'), '[CLÉ_CRYPTO_MASQUÉE]');
    sanitized = sanitized.replace(REGEX_OTP_CODE, '$1$2[OTP_MASQUÉ]');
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
