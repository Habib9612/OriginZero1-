import crypto from 'node:crypto';
import type {OriginZeroConfig} from '../config/env.ts';

export interface WaitlistEmailInput {
  to?: string;
  email?: string;
  workload: string;
  volume: string;
  submittedAt?: string;
}

export interface ResendSendResponse {
  data: {id: string} | null;
  error: {message: string; name?: string; statusCode?: number} | null;
}

export interface ResendClientLike {
  emails: {
    send(
      payload: {
        from: string;
        to: string[];
        replyTo?: string;
        subject: string;
        html: string;
        text: string;
        headers?: Record<string, string>;
      },
      options?: {idempotencyKey?: string}
    ): Promise<ResendSendResponse>;
  };
}

export interface EmailSendResult {
  sent: boolean;
  statusCode: number;
  id?: string;
  reason?: string;
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractDomain(address: string | null): string | null {
  if (!address) return null;
  const angleMatch = /<([^>]+)>/.exec(address);
  const emailPart = (angleMatch ? angleMatch[1] : address).trim();
  const atIdx = emailPart.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === emailPart.length - 1) return null;
  return emailPart.slice(atIdx + 1).toLowerCase();
}

const CONSUMER_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
]);

export function isConsumerEmailDomain(address: string | null | undefined): boolean {
  const domain = extractDomain(address ?? null);
  return domain !== null && CONSUMER_EMAIL_DOMAINS.has(domain);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ResendEmailService {
  private readonly apiKey: string | null;
  private readonly fromEmail: string | null;
  private readonly replyTo: string | null;
  private readonly injectedClient?: ResendClientLike;
  private readonly retryDelayMs: number;

  constructor(
    config?: Pick<OriginZeroConfig, 'email'>,
    options: {client?: ResendClientLike; retryDelayMs?: number} = {}
  ) {
    this.apiKey = config?.email.resendApiKey?.trim() || null;
    this.fromEmail = config?.email.resendFromEmail?.trim() || null;
    this.replyTo = config?.email.resendReplyTo?.trim() || null;
    this.injectedClient = options.client;
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 250);
  }

  isConfigured(): boolean {
    if (!this.fromEmail) return false;
    return Boolean(this.apiKey || this.injectedClient);
  }

  getStatus(): {
    configured: boolean;
    hasApiKey: boolean;
    hasFromEmail: boolean;
    fromDomain: string | null;
  } {
    return {
      configured: this.isConfigured(),
      hasApiKey: Boolean(this.apiKey),
      hasFromEmail: Boolean(this.fromEmail),
      fromDomain: extractDomain(this.fromEmail),
    };
  }

  private async getClient(): Promise<ResendClientLike> {
    if (this.injectedClient) {
      return this.injectedClient;
    }
    if (!this.apiKey) {
      throw new Error('RESEND_API_KEY is not configured.');
    }
    const {Resend} = await import('resend');
    return new Resend(this.apiKey) as unknown as ResendClientLike;
  }

  private async dispatchWithRetry(
    payload: {
      from: string;
      to: string[];
      replyTo?: string;
      subject: string;
      html: string;
      text: string;
      headers?: Record<string, string>;
    },
    idempotencyKey?: string
  ): Promise<EmailSendResult> {
    const client = await this.getClient();
    const maxAttempts = 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await client.emails.send(
          payload,
          idempotencyKey ? {idempotencyKey} : undefined
        );
        if (!res.error && res.data?.id) {
          return {sent: true, statusCode: 200, id: res.data.id};
        }
        const statusCode = res.error?.statusCode ?? 502;
        const retryable = statusCode === 429 || statusCode >= 500;
        if (retryable && attempt < maxAttempts) {
          if (this.retryDelayMs > 0) {
            await sleep(this.retryDelayMs);
          }
          continue;
        }
        return {
          sent: false,
          statusCode,
          reason: res.error?.message || 'resend_api_error',
        };
      } catch (err) {
        if (attempt < maxAttempts) {
          if (this.retryDelayMs > 0) {
            await sleep(this.retryDelayMs);
          }
          continue;
        }
        return {
          sent: false,
          statusCode: 502,
          reason: err instanceof Error ? err.message : 'resend_failed',
        };
      }
    }

    return {sent: false, statusCode: 502, reason: 'resend_failed'};
  }

  async sendWaitlistWelcomeEmail(input: WaitlistEmailInput): Promise<EmailSendResult> {
    if (!this.isConfigured() || !this.fromEmail) {
      return {sent: false, statusCode: 503, reason: 'resend_unconfigured'};
    }

    const recipient = (input.email ?? input.to ?? '').trim();
    if (!recipient) {
      return {sent: false, statusCode: 400, reason: 'missing_recipient'};
    }

    const safeWorkload = escapeHtml(input.workload);
    const safeVolume = escapeHtml(input.volume);
    const submittedAt = input.submittedAt || new Date().toISOString();
    const digest = crypto
      .createHash('sha256')
      .update(`${recipient}|${submittedAt}`)
      .digest('hex')
      .slice(0, 24);
    const idempotencyKey = `waitlist-${digest}`;

    const html = [
      '<div style="font-family:sans-serif;line-height:1.5;color:#111">',
      '<h2 style="margin-bottom:8px">OriginZero pilot application received</h2>',
      '<p>Thanks for applying to the OriginZero pilot.</p>',
      `<p><strong>Workload:</strong> ${safeWorkload}<br/><strong>Volume:</strong> ${safeVolume}</p>`,
      '<p>We review applications and issue API keys manually during the pilot.</p>',
      '</div>',
    ].join('');

    const text = [
      'Thanks for applying to the OriginZero pilot.',
      '',
      `Workload: ${input.workload}`,
      `Volume: ${input.volume}`,
      '',
      'We review applications and issue API keys manually during the pilot.',
    ].join('\n');

    return this.dispatchWithRetry(
      {
        from: this.fromEmail,
        to: [recipient],
        ...(this.replyTo ? {replyTo: this.replyTo} : {}),
        subject: 'OriginZero pilot application received',
        html,
        text,
      },
      idempotencyKey
    );
  }

  async sendTestEmail(input: {
    to: string;
    subject?: string;
    message?: string;
  }): Promise<EmailSendResult> {
    if (!this.isConfigured() || !this.fromEmail) {
      return {sent: false, statusCode: 503, reason: 'resend_unconfigured'};
    }

    const recipient = input.to.trim();
    const subject = input.subject?.trim() || 'OriginZero transactional email test';
    const message = input.message?.trim() || 'OriginZero Resend configuration check succeeded.';

    return this.dispatchWithRetry({
      from: this.fromEmail,
      to: [recipient],
      ...(this.replyTo ? {replyTo: this.replyTo} : {}),
      subject,
      html: `<p>${escapeHtml(message)}</p>`,
      text: message,
    });
  }

  async sendEmailVerification(input: {
    to: string;
    name: string;
    verifyUrl: string;
    token: string;
  }): Promise<EmailSendResult> {
    if (!this.isConfigured() || !this.fromEmail) {
      return {sent: false, statusCode: 503, reason: 'resend_unconfigured'};
    }
    const recipient = input.to.trim();
    const safeName = escapeHtml(input.name || 'Developer');
    const safeUrl = escapeHtml(input.verifyUrl);
    const html = [
      '<div style="font-family:sans-serif;line-height:1.5;color:#111">',
      '<h2 style="margin-bottom:8px">Verify your OriginZero email</h2>',
      `<p>Hi ${safeName}, confirm your email address to activate your OriginZero workspace.</p>`,
      `<p><a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#111;color:#fff;text-decoration:none;border-radius:999px">Verify Email</a></p>`,
      `<p style="font-size:12px;color:#666">Or copy this verification link: ${safeUrl}</p>`,
      '</div>',
    ].join('');
    const text = `Hi ${input.name || 'Developer'},\n\nVerify your OriginZero email address:\n${input.verifyUrl}\n`;
    return this.dispatchWithRetry({
      from: this.fromEmail,
      to: [recipient],
      ...(this.replyTo ? {replyTo: this.replyTo} : {}),
      subject: 'Verify your OriginZero account',
      html,
      text,
    });
  }

  async sendPasswordReset(input: {
    to: string;
    name: string;
    resetUrl: string;
  }): Promise<EmailSendResult> {
    if (!this.isConfigured() || !this.fromEmail) {
      return {sent: false, statusCode: 503, reason: 'resend_unconfigured'};
    }
    const recipient = input.to.trim();
    const safeName = escapeHtml(input.name || 'Developer');
    const safeUrl = escapeHtml(input.resetUrl);
    const html = [
      '<div style="font-family:sans-serif;line-height:1.5;color:#111">',
      '<h2 style="margin-bottom:8px">Reset your OriginZero password</h2>',
      `<p>Hi ${safeName}, we received a request to reset your OriginZero password. This link expires in 30 minutes.</p>`,
      `<p><a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#111;color:#fff;text-decoration:none;border-radius:999px">Reset Password</a></p>`,
      `<p style="font-size:12px;color:#666">If you did not request this, you can safely ignore this email.</p>`,
      '</div>',
    ].join('');
    const text = `Hi ${input.name || 'Developer'},\n\nReset your OriginZero password (valid for 30 minutes):\n${input.resetUrl}\n`;
    return this.dispatchWithRetry({
      from: this.fromEmail,
      to: [recipient],
      ...(this.replyTo ? {replyTo: this.replyTo} : {}),
      subject: 'Reset your OriginZero password',
      html,
      text,
    });
  }

  async sendRawEmail(input: {
    to: string;
    subject: string;
    html: string;
    text: string;
    idempotencyKey?: string;
    unsubscribeUrl?: string | null;
  }): Promise<EmailSendResult> {
    if (!this.isConfigured() || !this.fromEmail) {
      return {sent: false, statusCode: 503, reason: 'resend_unconfigured'};
    }
    const recipient = input.to.trim();
    if (!recipient) {
      return {sent: false, statusCode: 400, reason: 'missing_recipient'};
    }
    const headers: Record<string, string> = {};
    if (input.unsubscribeUrl) {
      headers['List-Unsubscribe'] = `<${input.unsubscribeUrl}>`;
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
    return this.dispatchWithRetry(
      {
        from: this.fromEmail,
        to: [recipient],
        ...(this.replyTo ? {replyTo: this.replyTo} : {}),
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(Object.keys(headers).length > 0 ? {headers} : {}),
      },
      input.idempotencyKey
    );
  }
}

export function isResendConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.RESEND_FROM_EMAIL?.trim());
}

export async function sendWaitlistWelcomeEmail(
  input: WaitlistEmailInput,
  env: NodeJS.ProcessEnv = process.env
): Promise<{sent: boolean; reason?: string}> {
  const service = new ResendEmailService({
    email: {
      resendApiKey: env.RESEND_API_KEY?.trim() || null,
      resendFromEmail: env.RESEND_FROM_EMAIL?.trim() || null,
      resendReplyTo: env.RESEND_REPLY_TO?.trim() || null,
    },
  });
  const res = await service.sendWaitlistWelcomeEmail(input);
  return res.sent ? {sent: true} : {sent: false, reason: res.reason};
}
