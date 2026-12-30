# OriginZero Firebase Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **User Identity Invariant**: A user document at `/users/{userId}` can only be created or modified by `request.auth.uid == userId`.
2. **Key Ownership Invariant**: An API key document at `/users/{userId}/api_keys/{keyId}` must have `incoming().userId == userId && userId == request.auth.uid`. No user can view, list, create, or revoke another developer's API keys.
3. **Retrieval Record Invariant**: A retrieval log at `/users/{userId}/retrievals/{retrievalId}` must belong to `request.auth.uid == userId`.
4. **Waitlist Invariant**: Anyone (including unauthenticated developers) can submit a waitlist entry to `/waitlist/{waitlistId}` with strict string limits, but waitlist records can never be read, listed, modified, or deleted by arbitrary clients (read/list restricted to admin or server).
5. **No Shadow Fields**: All documents must strictly validate keys and reject arbitrary injection of extra properties (`hasOnly`).
6. **Path Variable Hardening**: All `{userId}`, `{keyId}`, `{projectId}`, `{retrievalId}`, `{spaceId}`, `{datasetId}`, `{connectorId}`, and `{waitlistId}` parameters must pass `isValidId()` regex `^[a-zA-Z0-9_-]+$` and size constraints.
7. **Workspace Subcollection Isolation**: Documents under `/users/{userId}/projects/{projectId}`, `/users/{userId}/spaces/{spaceId}`, `/users/{userId}/datasets/{datasetId}`, and `/users/{userId}/connectors/{connectorId}` require verified owner identity, parent `/users/{userId}` existence on creation, and immutable IDs/ownership on updates.

---

## 2. The "Dirty Dozen" Payloads (Designed to Break Identity, Integrity, and State)

| # | Attack Vector | Target Path | Payload / Attack Attempt | Expected Result |
|---|---|---|---|---|
| 1 | Identity Spoofing | `/users/alice` | Attacker (Bob, `uid: bob`) attempts `setDoc` at `/users/alice` with `uid: "alice"` | `PERMISSION_DENIED` |
| 2 | Shadow Field Injection | `/users/alice` | Valid user Alice tries to inject `isAdmin: true` into her own `/users/alice` document | `PERMISSION_DENIED` |
| 3 | Denial of Wallet (Huge String) | `/waitlist/lead-1` | Attacker submits `url` or `workload` with 100KB junk text exceeding `maxLength` | `PERMISSION_DENIED` |
| 4 | ID Poisoning | `/users/../admin` | Attacker passes path traversal or invalid characters in `{userId}` | `PERMISSION_DENIED` |
| 5 | Cross-Tenant Key Snoop | `/users/alice/api_keys/key-1` | Attacker Bob attempts `getDoc` or `list` on Alice's `/api_keys` | `PERMISSION_DENIED` |
| 6 | Cross-Tenant Key Revoke | `/users/alice/api_keys/key-1` | Attacker Bob attempts `updateDoc` with `status: "revoked"` on Alice's key | `PERMISSION_DENIED` |
| 7 | Unauthenticated Waitlist Read | `/waitlist/lead-1` | Public user attempts `getDoc` on a waitlist lead to harvest emails | `PERMISSION_DENIED` |
| 8 | Waitlist Mass Listing | `/waitlist` | Public user attempts `getDocs` collection query on `/waitlist` | `PERMISSION_DENIED` |
| 9 | Key Status Value Poisoning | `/users/alice/api_keys/key-1` | Alice tries to update key status to invalid enum `"superadmin"` | `PERMISSION_DENIED` |
| 10 | Immutable Field Tampering | `/users/alice/api_keys/key-1` | Alice attempts to update `userId` or `createdAt` on an existing key | `PERMISSION_DENIED` |
| 11 | Cross-Tenant Retrieval Spoof | `/users/alice/retrievals/req-1` | Bob attempts to write a fake retrieval record into Alice's audit history | `PERMISSION_DENIED` |
| 12 | Blanket Query Leak | `/users` | Attacker queries `/users` without `where('uid', '==', request.auth.uid)` | `PERMISSION_DENIED` |

---

## 3. Test Runner & Verification Summary

The rules must satisfy all 12 negative test cases above, enforce strict schema blueprints, and guarantee zero client-side privilege escalation.
