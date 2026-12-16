export interface NavItem {
  label: string;
  href: string;
}

export const mainNav: NavItem[] = [
  { label: 'Capabilities', href: '/#features' },
  { label: 'API', href: '/api' },
  { label: 'MCP', href: '/mcp' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Docs', href: '/docs' },
];

export interface FooterGroup {
  title: string;
  items: NavItem[];
}

export const footerNav: FooterGroup[] = [
  {
    title: 'Platform',
    items: [
      { label: 'Unified API', href: '/api' },
      { label: 'GHOST Edge Cache', href: '/api' },
      { label: 'LITE HTTP Stream', href: '/api' },
      { label: 'LIVE Browser Pool', href: '/api' },
    ],
  },
  {
    title: 'Developers',
    items: [
      { label: 'MCP Protocol Server', href: '/mcp' },
      { label: 'Documentation', href: '/docs' },
      { label: 'Live Console', href: '/console' },
      { label: 'Pricing Calculator', href: '/pricing' },
    ],
  },
  {
    title: 'Infrastructure',
    items: [
      { label: 'Python Sidecar', href: '/api' },
      { label: 'SSRF Socket Guard', href: '/api' },
      { label: 'SQLite & Postgres', href: '/docs' },
      { label: 'Pricing Plans', href: '/pricing' },
    ],
  },
  {
    title: 'Pilot Program',
    items: [
      { label: 'Sign In / Register', href: '/login' },
      { label: 'API Reference', href: '/docs' },
      { label: 'Engineering Contact', href: 'mailto:engineering@originzero.dev' },
    ],
  },
];
