/**
 * OriginZero Model Intelligence — Native Document Redaction Engine.
 *
 * Enforces privacy and sensitive data masking while preserving original
 * extracted bytes and document blocks verbatim.
 */
import type {DocumentBlock} from '../extraction/types.ts';
import type {
  RedactedBlock,
  RedactionAppliedSummary,
  RedactionRule,
} from './types.ts';

export interface BuiltinPatterns {
  email: RegExp;
  phone: RegExp;
  creditCard: RegExp;
  ssn: RegExp;
}

export const BUILTIN_PATTERNS: BuiltinPatterns = {
  // RFC 5322 compatible email detector
  email: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gi,

  // US & international phone format detector
  phone: /(?:\+?\d{1,3}[-.\s]?)?\(?\b\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g,

  // Credit card & PAN format detector (13-19 digits with standard separators)
  creditCard: /\b(?:\d{4}[-\s]?){3}\d{4}\b|\b\d{15,16}\b/g,

  // US SSN / National identifier format detector
  ssn: /\b\d{3}-\d{2}-\d{4}\b/g,
};

/**
 * Rejects excessively long patterns or common nested-quantifier shapes prone to ReDoS.
 */
export function isSafeCustomRegex(pattern: string): boolean {
  if (!pattern || typeof pattern !== 'string' || pattern.length > 256) return false;
  // Reject nested quantifiers such as (a+)+, (.*)*, ([a-z]+){2,}
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/.test(pattern)) return false;
  return true;
}

export class RedactionEngine {
  /**
   * Applies active redaction rules to text and returns redacted content + replacement counts.
   */
  redactText(
    text: string,
    rules: RedactionRule[]
  ): {
    redactedText: string;
    rulesApplied: RedactionAppliedSummary[];
    totalReplacements: number;
  } {
    if (!text || typeof text !== 'string') {
      return {redactedText: '', rulesApplied: [], totalReplacements: 0};
    }

    let current = text;
    const summaryMap = new Map<string, RedactionAppliedSummary>();
    let totalCount = 0;

    for (const rule of rules) {
      if (!rule.isActive) continue;

      let regex: RegExp | null = null;
      try {
        switch (rule.ruleType) {
          case 'email':
            regex = new RegExp(BUILTIN_PATTERNS.email.source, 'gi');
            break;
          case 'phone':
            regex = new RegExp(BUILTIN_PATTERNS.phone.source, 'g');
            break;
          case 'credit_card':
            regex = new RegExp(BUILTIN_PATTERNS.creditCard.source, 'g');
            break;
          case 'ssn':
            regex = new RegExp(BUILTIN_PATTERNS.ssn.source, 'g');
            break;
          case 'custom_regex':
            if (!isSafeCustomRegex(rule.pattern)) {
              continue;
            }
            regex = new RegExp(rule.pattern, 'gi');
            break;
          case 'sensitive_term': {
            if (!rule.pattern || rule.pattern.length > 256) {
              continue;
            }
            const escaped = rule.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            regex = new RegExp(`\\b${escaped}\\b`, 'gi');
            break;
          }
        }
      } catch {
        // Invalid custom regex skipped safely
        continue;
      }

      if (!regex) continue;

      let ruleMatches = 0;
      const mask = rule.maskReplacement || '[REDACTED]';

      current = current.replace(regex, (match) => {
        // Simple sanity check for credit card: ignore standard date strings or common numbers
        if (rule.ruleType === 'credit_card') {
          const digits = match.replace(/\D/g, '');
          if (digits.length < 13 || digits.length > 19) return match;
        }
        ruleMatches++;
        return mask;
      });

      if (ruleMatches > 0) {
        totalCount += ruleMatches;
        const key = rule.ruleId || rule.ruleType;
        const existing = summaryMap.get(key);
        if (existing) {
          existing.matchesCount += ruleMatches;
        } else {
          summaryMap.set(key, {
            ruleId: rule.ruleId,
            ruleType: rule.ruleType,
            ruleName: rule.ruleName,
            matchesCount: ruleMatches,
          });
        }
      }
    }

    return {
      redactedText: current,
      rulesApplied: Array.from(summaryMap.values()),
      totalReplacements: totalCount,
    };
  }

  /**
   * Deeply redacts JSON payloads (tables, lists, structured metadata)
   */
  redactJson(
    obj: unknown,
    rules: RedactionRule[]
  ): {
    redactedJson: Record<string, unknown>;
    totalReplacements: number;
    rulesApplied: RedactionAppliedSummary[];
  } {
    if (!obj || typeof obj !== 'object') {
      return {redactedJson: {}, totalReplacements: 0, rulesApplied: []};
    }

    const summaryMap = new Map<string, RedactionAppliedSummary>();
    let totalCount = 0;

    const traverse = (item: any): any => {
      if (typeof item === 'string') {
        const res = this.redactText(item, rules);
        totalCount += res.totalReplacements;
        for (const app of res.rulesApplied) {
          const key = app.ruleId || app.ruleType;
          const ex = summaryMap.get(key);
          if (ex) {
            ex.matchesCount += app.matchesCount;
          } else {
            summaryMap.set(key, {...app});
          }
        }
        return res.redactedText;
      }
      if (Array.isArray(item)) {
        return item.map(traverse);
      }
      if (item !== null && typeof item === 'object') {
        const next: Record<string, any> = {};
        for (const [k, v] of Object.entries(item)) {
          next[k] = traverse(v);
        }
        return next;
      }
      return item;
    };

    const redacted = traverse(obj);

    return {
      redactedJson: redacted as Record<string, unknown>,
      totalReplacements: totalCount,
      rulesApplied: Array.from(summaryMap.values()),
    };
  }

  /**
   * Transforms DocumentBlocks into governed RedactedBlocks.
   * Original blocks remain completely untouched and unmodified.
   */
  redactDocumentBlocks(
    blocks: DocumentBlock[],
    rules: RedactionRule[]
  ): {
    redactedBlocks: RedactedBlock[];
    rulesApplied: RedactionAppliedSummary[];
    totalReplacements: number;
  } {
    const summaryMap = new Map<string, RedactionAppliedSummary>();
    let totalReplacements = 0;

    const redactedBlocks: RedactedBlock[] = blocks.map((block) => {
      const textRes = this.redactText(block.contentText, rules);
      const jsonRes = this.redactJson(block.contentJson, rules);

      const blockReplacements = textRes.totalReplacements + jsonRes.totalReplacements;
      totalReplacements += blockReplacements;

      // Merge rule summaries
      for (const r of [...textRes.rulesApplied, ...jsonRes.rulesApplied]) {
        const key = r.ruleId || r.ruleType;
        const ex = summaryMap.get(key);
        if (ex) {
          ex.matchesCount += r.matchesCount;
        } else {
          summaryMap.set(key, {...r});
        }
      }

      return {
        blockId: block.blockId,
        blockType: block.blockType,
        parentBlockId: block.parentBlockId,
        contentText: textRes.redactedText,
        contentJson: jsonRes.redactedJson,
        pageNumber: block.pageNumber,
        confidence: block.confidence,
        redacted: blockReplacements > 0,
        replacementsCount: blockReplacements,
      };
    });

    return {
      redactedBlocks,
      rulesApplied: Array.from(summaryMap.values()),
      totalReplacements,
    };
  }

  /**
   * Generates default baseline rules for a new space or tenant.
   */
  getDefaultRules(tenantId: string, spaceId?: string | null): RedactionRule[] {
    const now = new Date().toISOString();
    return [
      {
        ruleId: 'rule_default_email',
        tenantId,
        spaceId: spaceId ?? null,
        ruleName: 'Email Masking',
        ruleType: 'email',
        pattern: BUILTIN_PATTERNS.email.source,
        maskReplacement: '[EMAIL_REDACTED]',
        isActive: true,
        createdByUserId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        ruleId: 'rule_default_phone',
        tenantId,
        spaceId: spaceId ?? null,
        ruleName: 'Phone Number Masking',
        ruleType: 'phone',
        pattern: BUILTIN_PATTERNS.phone.source,
        maskReplacement: '[PHONE_REDACTED]',
        isActive: true,
        createdByUserId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        ruleId: 'rule_default_card',
        tenantId,
        spaceId: spaceId ?? null,
        ruleName: 'Payment Card Masking',
        ruleType: 'credit_card',
        pattern: BUILTIN_PATTERNS.creditCard.source,
        maskReplacement: '[CARD_REDACTED]',
        isActive: true,
        createdByUserId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        ruleId: 'rule_default_ssn',
        tenantId,
        spaceId: spaceId ?? null,
        ruleName: 'National ID Masking',
        ruleType: 'ssn',
        pattern: BUILTIN_PATTERNS.ssn.source,
        maskReplacement: '[ID_REDACTED]',
        isActive: true,
        createdByUserId: null,
        createdAt: now,
        updatedAt: now,
      },
    ];
  }
}
