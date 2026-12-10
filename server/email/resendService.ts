/**
 * Optional Resend transactional email. Fails closed when unconfigured.
 */
export interface WaitlistEmailInput {
  to: string;
  workload: string;
  volume: string;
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
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM_EMAIL?.trim();
  const replyTo = env.RESEND_REPLY_TO?.trim();
  if (!apiKey || !from) {
    return {sent: false, reason: 'resend_unconfigured'};
  }

  try {
    const {Resend} = await import('resend');
    const resend = new Resend(apiKey);
    const result = await resend.emails.send({
      from,
      to: input.to,
      replyTo: replyTo || undefined,
      subject: 'OriginZero pilot application received',
      text: [
        'Thanks for applying to the OriginZero pilot.',
        '',
        `Workload: ${input.workload}`,
        `Volume: ${input.volume}`,
        '',
        'We review applications and issue API keys manually during the pilot.',
        'You will receive your oz_live_ key from the OriginZero team.',
      ].join('\n'),
    });
    if ((result as {error?: unknown}).error) {
      return {sent: false, reason: 'resend_api_error'};
    }
    return {sent: true};
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : 'resend_failed',
    };
  }
}
