# VideoMind AI — Security Specification

## 1. Data Invariants
1. **Identity Isolation**: Every private record (`users`, `videos`, `analyses`, `conversations`, `messages`, `jobs`, `subscriptions`, `creditTransactions`, `usageLogs`) carries an immutable `ownerId` (or `uid`) equal to `request.auth.uid`.
2. **PII Isolation**: `users/{userId}` contains `email` and is readable strictly by the owning user or verified owner-admin (`hafsashamimakhtar@gmail.com`). Blanket `isSignedIn()` reads and list queries on `users` are denied.
3. **Role & Entitlement Integrity**: Users cannot self-assign `role: 'admin'`, `plan: 'pro'`, or `plan: 'ultra'`, nor inflate `creditBalance` beyond initial allowance (`20`) on signup.
4. **Master Gate on Subcollections**: `/conversations/{conversationId}/messages/{messageId}` verifies the parent conversation exists and belongs to `request.auth.uid` (or admin).
5. **Immutable Audit Logs**: `creditTransactions` and `usageLogs` are append-only; client updates and deletes are denied except owner cleanup on deletion or admin.
6. **Temporal Integrity**: `createdAt == request.time` on creation; `updatedAt == request.time` on updates.
7. **Terminal State Lock**: Jobs with status `completed` or `failed` cannot be mutated back to `running` by non-admins.
8. **Size & Regex Guards**: Every document ID matches `^[a-zA-Z0-9_\-]+$` (max 128 chars). Every string field enforces `.size() <= MAX`. Every array field enforces `.size() <= MAX`.

## 2. Dirty Dozen Adversarial Payloads (All Expected: `PERMISSION_DENIED`)
1. **Self-Admin Signup**: Create `/users/u1` with `{ role: "admin" }`.
2. **Free-to-Ultra Escalation**: Update `/users/u1` changing `plan` from `"free"` to `"ultra"`.
3. **Fake Subscription Activation**: Update `/subscriptions/u1` to `{ plan: "pro", status: "active" }`.
4. **Shadow Field Injection**: Create `/videos/v1` containing an unexpected ghost key `isPublic: true`.
5. **Cross-User Video Read**: Authenticated user `u2` calls `get` on `/videos/u1_video`.
6. **Blanket User List Scrape**: Authenticated user `u2` calls `list` on `/users`.
7. **Email Spoof Admin Bypass**: Token with `email: "hafsashamimakhtar@gmail.com"` and `email_verified: false`.
8. **Orphaned Message Write**: Create `/conversations/fake_conv/messages/m1` where `fake_conv` belongs to another user.
9. **ID Poisoning**: Create `/videos/<1500-char-junk-id>`.
10. **Immutable Ledger Tamper**: Update `/creditTransactions/tx1` to change `amount: 500`.
11. **Terminal Job Re-run**: Update `/jobs/j1` from `status: "completed"` back to `status: "queued"`.
12. **Forged Timestamp**: Create `/analyses/a1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.

## 3. Red Team Audit Checklist
- Default-deny catch-all at top of rules: PASS
- No `incoming()` or `request.resource` in `allow read`/`allow delete`: PASS
- `isValid[Entity](incoming())` wraps every `create` and `update`: PASS
- `affectedKeys().hasOnly(...)` on every update action branch: PASS
- `request.auth.token.email_verified == true` enforced on admin email check and standard writes: PASS
