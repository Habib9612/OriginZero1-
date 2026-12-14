# EMERGENCY: Restore server.ts

A partial push truncated `server.ts` on main (~587 bytes). Restore immediately:

```bash
git fetch origin
git checkout e11e5e3ea6b22804942eb78824679be44e87c27d -- server.ts
```

Then add these two lines:

1. After the IntelligenceEngine import:
```ts
import {installGhostRetrieveHook} from './server/memory/installGhostRetrieveHook.ts';
```

2. After `const engine = new IntelligenceEngine({config, registry});`:
```ts
  installGhostRetrieveHook(engine);
```

Commit and push.

Phase 1 Ghost field memory modules are already on main and tested (3/3).
