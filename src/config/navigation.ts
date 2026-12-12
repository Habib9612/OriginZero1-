export interface NavItem {
  label: string;
  href: string;
}

export const mainNav: NavItem[] = [
  { label: 'Capabilities', href: '#features' },
  { label: 'Architecture', href: '#architecture' },
  { label: 'MCP', href: '#mcp' },
  { label: 'SDK', href: '#sdk' },
  { label: 'Console', href: '#portal' },
  { label: 'Pricing', href: '#pricing' },
];

export interface FooterGroup {
  title: string;
  items: NavItem[];
}

export const footerNav: FooterGroup[] = [
  {
    title: 'Platform',
    items: [
      { label: 'GHOST Edge Cache', href: '#architecture' },
      { label: 'LITE HTTP Stream', href: '#architecture' },
      { label: 'EDGE Quality Gate', href: '#architecture' },
      { label: 'LIVE Browser Pool', href: '#architecture' },
    ],
  },
  {
    title: 'Developers',
    items: [
      { label: 'MCP Protocol Server', href: '#mcp' },
      { label: 'Live Playground', href: '#portal' },
      { label: 'TypeScript & Python SDK', href: '#sdk' },
      { label: 'Savings Model', href: '#architecture' },
      { label: 'Benchmarks', href: '#portal' },
    ],
  },
  {
    title: 'Infrastructure',
    items: [
      { label: 'Python Sidecar', href: '#features' },
      { label: 'SSRF Socket Guard', href: '#features' },
      { label: 'SQLite & Firestore', href: '#portal' },
      { label: 'Pricing', href: '#pricing' },
    ],
  },
  {
    title: 'Pilot Program',
    items: [
      { label: 'Request Credentials', href: '#access' },
      { label: 'Technical FAQ', href: '#faq' },
      { label: 'Engineering Contact', href: 'mailto:engineering@originzero.dev' },
    ],
  },
];
