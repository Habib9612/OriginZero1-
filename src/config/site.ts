const waitlistKey = (import.meta.env.VITE_WAITLIST_KEY as string | undefined)?.trim() || 'Ak5eQKy08vijAU8UEsmh';

export const siteConfig = {
  name: 'OriginZero',
  tagline: 'The web access infrastructure for AI agents. One API across edge cache, direct HTTP, and managed browser sandboxes.',
  email: 'engineering@originzero.dev',
  waitlistKey,
  waitlistActionUrl: `https://waitlister.me/s/${encodeURIComponent(waitlistKey)}`,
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
