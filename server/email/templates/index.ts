/**
 * OriginZero Lifecycle & Transactional Email Templates.
 */
import {renderEmailLayout} from './layout.ts';

export type LifecycleEmailType =
  | 'welcome'
  | 'security'
  | 'onboarding_nudge'
  | 'first_value'
  | 'usage_threshold'
  | 'finetune_completed'
  | 'weekly_digest';

export interface EmailTypeMetadata {
  emailType: LifecycleEmailType;
  label: string;
  description: string;
  transactional: boolean;
  defaultEnabled: boolean;
}

export const EMAIL_TYPE_CATALOG: readonly EmailTypeMetadata[] = [
  {
    emailType: 'welcome',
    label: 'Welcome & Quickstart',
    description: 'Sent once after you verify your email with your first working API call.',
    transactional: true,
    defaultEnabled: true,
  },
  {
    emailType: 'security',
    label: 'Security & Account Alerts',
    description: 'Password resets, email verification, and critical account notices.',
    transactional: true,
    defaultEnabled: true,
  },
  {
    emailType: 'onboarding_nudge',
    label: 'Setup Reminders',
    description: 'A single day-2 reminder if your workspace checklist is still incomplete.',
    transactional: false,
    defaultEnabled: true,
  },
  {
    emailType: 'first_value',
    label: 'First Query Milestone',
    description: 'Tips for what to try next after your first successful retrieval or search.',
    transactional: false,
    defaultEnabled: true,
  },
  {
    emailType: 'usage_threshold',
    label: 'Quota & Spend Warnings',
    description: 'Alerts when your workspace reaches 80% of its monthly quota or spending limit.',
    transactional: false,
    defaultEnabled: true,
  },
  {
    emailType: 'finetune_completed',
    label: 'Fine-Tuning Completions',
    description: 'Notification when a fine-tuning job finishes and registers a new model.',
    transactional: false,
    defaultEnabled: true,
  },
  {
    emailType: 'weekly_digest',
    label: 'Weekly Digest',
    description: 'Optional weekly summary of requests served, cache hit rate, top sources, and spend.',
    transactional: false,
    defaultEnabled: false,
  },
] as const;

export const TRANSACTIONAL_EMAIL_TYPES = new Set<LifecycleEmailType>(
  EMAIL_TYPE_CATALOG.filter((item) => item.transactional).map((item) => item.emailType)
);

export const ALL_EMAIL_TYPES = new Set<LifecycleEmailType>(
  EMAIL_TYPE_CATALOG.map((item) => item.emailType)
);

export interface RenderedTemplate {
  emailType: LifecycleEmailType;
  transactional: boolean;
  subject: string;
  html: string;
  text: string;
}

export function renderWelcomeEmail(input: {
  name: string;
  baseUrl: string;
}): RenderedTemplate {
  const curlExample = [
    `curl -X POST "${input.baseUrl}/api/retrieve" \\`,
    `  -H "Authorization: Bearer YOUR_API_KEY" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"url":"https://example.com"}'`,
  ].join('\n');

  const body = renderEmailLayout({
    eyebrow: 'Welcome',
    heading: "Your workspace is ready — here's your first API call",
    bodyParagraphs: [
      `Hi ${input.name || 'Developer'}, your email is verified and your OriginZero workspace is active.`,
      'Create an API key in the console, then run this request to fetch clean Markdown from any public web page:',
    ],
    codeBlock: curlExample,
    ctaLabel: 'Open quickstart docs',
    ctaUrl: `${input.baseUrl}/docs`,
    footerNote: 'This is a transactional welcome message for your verified OriginZero account.',
  });

  return {
    emailType: 'welcome',
    transactional: true,
    subject: "Your workspace is ready — here's your first API call",
    html: body.html,
    text: body.text,
  };
}

export function renderOnboardingNudgeEmail(input: {
  name: string;
  remainingSteps: number;
  missingLabels: string[];
  baseUrl: string;
  unsubscribeUrl?: string | null;
}): RenderedTemplate {
  const countLabel = input.remainingSteps === 1 ? '1 step' : `${input.remainingSteps} steps`;
  const missingSummary =
    input.missingLabels.length > 0
      ? `Remaining steps: ${input.missingLabels.join(', ')}.`
      : 'Finish your workspace setup checklist to run your first grounded query.';

  const body = renderEmailLayout({
    eyebrow: 'Setup',
    heading: `You're ${countLabel} from your first search`,
    bodyParagraphs: [
      `Hi ${input.name || 'Developer'}, you created your OriginZero workspace a couple of days ago and your setup checklist is almost done.`,
      missingSummary,
      'Jump back into the overview to pick up right where you left off.',
    ],
    ctaLabel: 'Continue workspace setup',
    ctaUrl: `${input.baseUrl}/console/overview`,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  return {
    emailType: 'onboarding_nudge',
    transactional: false,
    subject: `You're ${countLabel} from your first search`,
    html: body.html,
    text: body.text,
  };
}

export function renderFirstValueEmail(input: {
  name: string;
  actionLabel: string;
  baseUrl: string;
  unsubscribeUrl?: string | null;
}): RenderedTemplate {
  const body = renderEmailLayout({
    eyebrow: 'Milestone',
    heading: "Your first query worked — here's what to try next",
    bodyParagraphs: [
      `Nice work, ${input.name || 'Developer'} — your first ${input.actionLabel} completed successfully.`,
      'Next steps to get the most from OriginZero: upload a document into the vault, organize it into a Knowledge Space, and connect your AI agent over MCP.',
    ],
    ctaLabel: 'Explore the console',
    ctaUrl: `${input.baseUrl}/console/playground`,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  return {
    emailType: 'first_value',
    transactional: false,
    subject: "Your first query worked — here's what to try next",
    html: body.html,
    text: body.text,
  };
}

export function renderUsageThresholdEmail(input: {
  name: string;
  metricLabel: string;
  usedPct: number;
  usedFormatted: string;
  limitFormatted: string;
  baseUrl: string;
  unsubscribeUrl?: string | null;
}): RenderedTemplate {
  const body = renderEmailLayout({
    eyebrow: 'Usage Alert',
    heading: "Approaching your limit — here's how to raise it",
    bodyParagraphs: [
      `Hi ${input.name || 'Developer'}, your workspace has used ${Math.round(input.usedPct)}% of its monthly ${input.metricLabel} (${input.usedFormatted} of ${input.limitFormatted}).`,
      'To avoid interrupted requests, upgrade your plan or adjust your workspace spending limit in Billing.',
    ],
    ctaLabel: 'Manage billing & limits',
    ctaUrl: `${input.baseUrl}/console/billing`,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  return {
    emailType: 'usage_threshold',
    transactional: false,
    subject: "Approaching your limit — here's how to raise it",
    html: body.html,
    text: body.text,
  };
}

export function renderFinetuneCompletedEmail(input: {
  name: string;
  jobName: string;
  modelId: string;
  baseUrl: string;
  unsubscribeUrl?: string | null;
}): RenderedTemplate {
  const body = renderEmailLayout({
    eyebrow: 'Model Studio',
    heading: 'Your fine-tuning job finished — model registered',
    bodyParagraphs: [
      `Hi ${input.name || 'Developer'}, your fine-tuning job "${input.jobName}" finished cleanly.`,
      `Your registered model ID is ${input.modelId}. Open Model Studio to evaluate quality and run comparisons before routing live traffic.`,
    ],
    ctaLabel: 'View model in console',
    ctaUrl: `${input.baseUrl}/studio/models`,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  return {
    emailType: 'finetune_completed',
    transactional: false,
    subject: 'Your fine-tuning job finished — model registered',
    html: body.html,
    text: body.text,
  };
}

export function renderWeeklyDigestEmail(input: {
  name: string;
  requestsServed: number;
  cacheHitRatePct: number;
  topSources: string[];
  spendFormatted: string;
  baseUrl: string;
  unsubscribeUrl?: string | null;
}): RenderedTemplate {
  const sourcesText =
    input.topSources.length > 0
      ? `Top sources: ${input.topSources.slice(0, 5).join(', ')}.`
      : 'No external sources queried this week.';

  const summaryBlock = [
    `Requests served : ${input.requestsServed.toLocaleString()}`,
    `Cache hit rate  : ${input.cacheHitRatePct.toFixed(1)}%`,
    `Estimated spend : ${input.spendFormatted}`,
  ].join('\n');

  const body = renderEmailLayout({
    eyebrow: 'Weekly Digest',
    heading: 'Your OriginZero weekly summary',
    bodyParagraphs: [
      `Hi ${input.name || 'Developer'}, here is your weekly snapshot across web retrieval and model usage.`,
      sourcesText,
    ],
    codeBlock: summaryBlock,
    ctaLabel: 'Open usage overview',
    ctaUrl: `${input.baseUrl}/console/overview`,
    unsubscribeUrl: input.unsubscribeUrl,
  });

  return {
    emailType: 'weekly_digest',
    transactional: false,
    subject: 'Your OriginZero weekly summary',
    html: body.html,
    text: body.text,
  };
}

export function renderWaitlistInviteEmail(input: {
  email: string;
  inviteUrl: string;
  expiresHours?: number;
}): {subject: string; html: string; text: string} {
  const hours = input.expiresHours ?? 24;
  const body = renderEmailLayout({
    eyebrow: 'Invitation',
    heading: "You're invited to OriginZero",
    bodyParagraphs: [
      'Your spot on the OriginZero waitlist is ready.',
      `Use the single-use invite link below to create your workspace. For security, this link expires in ${hours} hours.`,
    ],
    ctaLabel: 'Create your workspace',
    ctaUrl: input.inviteUrl,
    footerNote: `Sent to ${input.email} because you joined the OriginZero waitlist.`,
  });

  return {
    subject: "You're invited to OriginZero",
    html: body.html,
    text: body.text,
  };
}
