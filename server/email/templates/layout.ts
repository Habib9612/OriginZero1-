/**
 * OriginZero Branded Email Layout Helper.
 * Plain-text + HTML with Figtree-compatible system font stack, indigo accent,
 * zero external image dependencies.
 */
import {escapeHtml} from '../resendService.ts';

export function sanitizeEmailUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // fall through
  }
  return 'https://originzero.local';
}

export interface RenderedEmailLayout {
  html: string;
  text: string;
}

export function renderEmailLayout(input: {
  eyebrow: string;
  heading: string;
  bodyParagraphs: string[];
  codeBlock?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
  unsubscribeUrl?: string | null;
}): RenderedEmailLayout {
  const safeEyebrow = escapeHtml(input.eyebrow);
  const safeHeading = escapeHtml(input.heading);
  const paragraphsHtml = input.bodyParagraphs
    .map(
      (p) =>
        `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#1f2937;">${escapeHtml(p)}</p>`
    )
    .join('');

  const codeHtml = input.codeBlock
    ? `<pre style="margin:16px 0;padding:14px 16px;background:#111827;color:#f9fafb;font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;line-height:1.5;overflow-x:auto;border-left:4px solid #4f46e5;">${escapeHtml(input.codeBlock)}</pre>`
    : '';

  const safeCtaUrl = input.ctaUrl ? sanitizeEmailUrl(input.ctaUrl) : null;
  const ctaHtml =
    input.ctaLabel && safeCtaUrl
      ? `<p style="margin:22px 0 8px 0;"><a href="${escapeHtml(safeCtaUrl)}" style="display:inline-block;padding:11px 20px;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;letter-spacing:-0.01em;">${escapeHtml(input.ctaLabel)}</a></p>`
      : '';

  const safeUnsub = input.unsubscribeUrl ? sanitizeEmailUrl(input.unsubscribeUrl) : null;
  const unsubHtml = safeUnsub
    ? `<p style="margin:8px 0 0 0;font-size:12px;color:#6b7280;">Don't want these emails? <a href="${escapeHtml(safeUnsub)}" style="color:#4f46e5;text-decoration:underline;">Unsubscribe in one click</a>.</p>`
    : '';

  const footerNoteHtml = input.footerNote
    ? `<p style="margin:0;font-size:12px;color:#6b7280;">${escapeHtml(input.footerNote)}</p>`
    : `<p style="margin:0;font-size:12px;color:#6b7280;">OriginZero — Web Retrieval &amp; Model Intelligence Infrastructure.</p>`;

  const html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>',
    '<body style="margin:0;padding:24px 12px;background:#f4f5f7;font-family:\'Figtree\',-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#111827;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;">',
    '<tr><td style="padding:20px 28px;border-bottom:1px solid #e5e7eb;background:#ffffff;">',
    '<span style="font-size:16px;font-weight:700;letter-spacing:-0.03em;color:#111827;">Origin<span style="color:#4f46e5;">Zero</span></span>',
    `<span style="margin-left:10px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.1em;color:#4f46e5;">${safeEyebrow}</span>`,
    '</td></tr>',
    '<tr><td style="padding:28px;">',
    `<h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;letter-spacing:-0.02em;color:#111827;">${safeHeading}</h1>`,
    paragraphsHtml,
    codeHtml,
    ctaHtml,
    '</td></tr>',
    '<tr><td style="padding:18px 28px;border-top:1px solid #e5e7eb;background:#f9fafb;">',
    footerNoteHtml,
    unsubHtml,
    '</td></tr>',
    '</table></body></html>',
  ].join('');

  const textParts: string[] = [
    `ORIGINZERO · ${input.eyebrow.toUpperCase()}`,
    '',
    input.heading,
    '',
    ...input.bodyParagraphs,
  ];
  if (input.codeBlock) {
    textParts.push('', input.codeBlock);
  }
  if (input.ctaLabel && safeCtaUrl) {
    textParts.push('', `${input.ctaLabel}: ${safeCtaUrl}`);
  }
  textParts.push('', '---', input.footerNote || 'OriginZero — Web Retrieval & Model Intelligence Infrastructure.');
  if (safeUnsub) {
    textParts.push(`Unsubscribe: ${safeUnsub}`);
  }

  return {
    html,
    text: textParts.join('\n'),
  };
}
