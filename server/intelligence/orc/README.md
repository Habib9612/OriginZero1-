# OriginZero Reflex Core (ORC)

Verification-first active intelligence conductor.

## What it is

A pure, feature-gated decision layer that scores epistemic utility and recommends the next platform action:

`RETRIEVE_FOR_GAPS | VERIFY_CLAIMS | EMIT_CLAIM_BACKED_DATASET | EVAL_MODEL | DISTILL_OR_FINETUNE | BLOCK_OR_REVIEW | NOOP`

It does **not** mutate retrieval, GIE, or training by itself. Callers enqueue work only when `ORIGINZERO_ORC_ENABLED=true` and policy allows.

## Utility (uncalibrated heuristics)

```
U = α·V − β·C − γ·$ + δ·Δ_eval − ε·R
```

- `V` verified mass (GIE)
- `C` contradiction mass
- `$` recent cost units
- `Δ_eval` student vs base/teacher
- `R` training-risk fraction (rights/governance)

## Safety

- Default **dryRun=true** → never selects `DISTILL_OR_FINETUNE`
- `ORIGINZERO_ORC_ENABLED` defaults **off** (read from env in `isOrcEnabled`)
- Claim-backed emit stays local-training compatible (`localTrainingCompatible: true`)
- No dependency on rewriting `env.ts`

## Usage

```ts
import {runOrcCycle, isOrcEnabled} from './intelligence/orc/index.ts';

if (isOrcEnabled()) {
  const result = runOrcCycle({
    goal: 'emit_training_data',
    snapshot: { /* OrcEpistemicSnapshot from GIE + metering */ },
    dryRun: true, // keep true until workers are wired
  });
  // result.selected.action + result.selected.params
}
```

## Tests

```bash
npx vitest run tests/orc_conductor.test.ts
# or standalone:
node --experimental-strip-types run_orc_tests.mjs
```
