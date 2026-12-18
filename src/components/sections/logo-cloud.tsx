import { ecosystemStack, ecosystemTitle } from '@/src/data/home';

export function LogoCloud() {
  return (
    <section aria-labelledby="ecosystem-title" className="border-b border-border bg-card">
      <div className="container-page py-10 sm:py-12">
        <div className="flex flex-col items-center justify-between gap-6 lg:flex-row">
          <h2
            id="ecosystem-title"
            className="text-center font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground lg:text-left lg:max-w-[210px] shrink-0"
          >
            {ecosystemTitle}
          </h2>
          <ul className="grid w-full grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-xl border border-border bg-background sm:grid-cols-4 sm:divide-y-0 lg:grid-cols-8">
            {ecosystemStack.map((name) => (
              <li
                key={name}
                className="flex h-12 items-center justify-center bg-card px-3 font-mono text-xs font-semibold tracking-tight text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
              >
                {name}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
