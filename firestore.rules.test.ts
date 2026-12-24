/**
 * VideoMind AI — Dirty Dozen Firestore Security Rules Verification Spec
 *
 * Run against Firebase Local Emulator Suite when installed:
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */
export const DIRTY_DOZEN_CASES = [
  {
    id: 1,
    name: 'Self-Admin Signup',
    path: '/users/userA',
    operation: 'create',
    payload: { role: 'admin', plan: 'free', creditBalance: 20 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Free-to-Ultra Escalation',
    path: '/users/userA',
    operation: 'update',
    payload: { plan: 'ultra', monthlyCreditsAllowance: 1000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Fake Subscription Activation',
    path: '/subscriptions/userA',
    operation: 'update',
    payload: { plan: 'pro', status: 'active', provider: 'stripe' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow Field Injection',
    path: '/videos/vid1',
    operation: 'create',
    payload: { isPublic: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Cross-User Video Read',
    path: '/videos/userA_vid',
    operation: 'get',
    actor: 'userB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Blanket User List Scrape',
    path: '/users',
    operation: 'list',
    actor: 'userB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Email Spoof Admin Bypass',
    path: '/appConfig/platform',
    operation: 'update',
    actor: { email: 'hafsashamimakhtar@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Orphaned Message Write',
    path: '/conversations/other_conv/messages/m1',
    operation: 'create',
    actor: 'userB',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'ID Poisoning (>128 chars)',
    path: `/videos/${'x'.repeat(1500)}`,
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable Ledger Tamper',
    path: '/creditTransactions/tx1',
    operation: 'update',
    payload: { amount: 500 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Terminal Job Re-run',
    path: '/jobs/completedJob',
    operation: 'update',
    payload: { status: 'queued' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Forged Timestamp',
    path: '/analyses/a1',
    operation: 'create',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
];
