const waitlistKey = (import.meta.env?.VITE_WAITLIST_KEY as string | undefined)?.trim() || '';

export const siteConfig = {
  name: 'OriginZero',
  tagline: 'The web access infrastructure for AI agents. One API across edge cache, direct HTTP, and managed browser sandboxes.',
  email: 'engineering@originzero.dev',
  waitlistKey,
  waitlistActionUrl: waitlistKey
    ? `https://waitlister.me/s/${encodeURIComponent(waitlistKey)}`
    : '/api/waitlist',
  cta: {
    primary: {
      label: 'Get API Access',
      href: '#access',
    },
    waitlist: {
      label: 'Join Waitlist',
      href: '#access',
    },
    secondary: {
      label: 'Open Console',
      href: '#portal',
    },
  },
  links: {
    github: '#sdk',
    docs: '#portal',
  },
} as const;
