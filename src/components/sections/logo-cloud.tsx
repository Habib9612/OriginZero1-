import { ecosystemStack, ecosystemTitle } from '@/src/data/home';

export function LogoCloud() {
  return (
    <section aria-labelledby="ecosystem-title" className="border-t border-border bg-card/50 py-12 sm:py-16">
      <div className="container-page">
        <h2 id="ecosystem-title" className="text-center text-xs font-mono font-medium uppercase tracking-[0.14em] text-muted-foreground">
          {ecosystemTitle}
        </h2>
        <ul className="mt-8 grid grid-cols-2 items-center gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {ecosystemStack.map((name) => (
            <li
              key={name}
              className="flex h-11 items-center justify-center rounded-xl border border-border/80 bg-card px-3 text-sm font-semibold tracking-tight text-muted-foreground shadow-subtle transition-colors hover:border-slate-300 hover:text-foreground"
            >
              {name}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
