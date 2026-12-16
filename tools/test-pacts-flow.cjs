'use strict';

// node --test tools/test-pacts-flow.cjs
// Only parse the full page. Exercise the actual browser functions in a fresh
// context with synthetic users, tab storage and an entirely in-memory transport.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const html = readFileSync(join(__dirname, '../pacts/index.html'), 'utf8');
const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi), m => m[1]);
const page = scripts.find(s => s.includes('function claimGuestPacts('));
assert.ok(page, 'Pacts main script is missing');

function between(start, end) {
  const from = page.indexOf(start);
  const to = page.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, 'Cannot find production block ' + start + ' … ' + end);
  return page.slice(from, to);
}

test('every inline Pacts script parses', () => {
  for (const source of scripts) new vm.Script(source, { filename: 'pacts/index.html' });
});

const transferId = '12345678-1234-4000-8000-000000000001';
const proof = 'synthetic-guest-proof';
const destination = () => ({
  uid: 'owner', isAnonymous: false, email: 'owner@example.invalid',
  emailVerified: false, providerData: [{ providerId: 'password' }],
  getIdToken: async () => 'synthetic-owner-proof',
});
const guest = () => ({ uid: 'guest', isAnonymous: true, getIdToken: async () => proof });
const completed = { transferId, moved: ['one'], skipped: [], hasMore: false, complete: true };
const more = { ...completed, hasMore: true, complete: false };
const transportError = new Error('synthetic offline');
const receiptKey = 'pp-transfer:owner';
const plain = value => JSON.parse(JSON.stringify(value));

function controls() {
  const fields = new Map();
  function get(id) {
    if (!fields.has(id)) {
      const handlers = {};
      fields.set(id, {
        value: '', textContent: '', disabled: false,
        addEventListener(type, handler) { handlers[type] = handler; },
        fire(type = 'click') {
          assert.ok(handlers[type], id + ' needs a ' + type + ' handler');
          return handlers[type]({ target: this, currentTarget: this, preventDefault() {} });
        },
      });
    }
    return fields.get(id);
  }
  const account = {
    dataset: {}, innerHTML: '', replaceChildren() { this.innerHTML = ''; },
    querySelectorAll() { return ['a-google', 'a-apple', 'a-new', 'a-in', 'a-forgot'].map(get); },
  };
  return { get, account };
}

const noop = () => {};
function harness({ user = destination(), responses = [], storage = new Map(), authApi = {}, blocked = false } = {}) {
  const auth = { currentUser: user };
  const cloud = { on: true, uid: user?.uid ?? null, anon: !user || user.isAnonymous, fb: { auth, A: authApi } };
  const calls = [], { get, account } = controls();
  const context = {
    cloud, PACTS_PROJECT: 'offline-only', SHARED_ACCOUNTS: true, EMAIL_SIGNIN: false,
    ready: Promise.resolve(true), crypto: { randomUUID: () => transferId },
    AbortSignal: { timeout: noop }, console: { warn: noop },
    sessionStorage: {
      getItem: key => blocked ? null : storage.get(key) ?? null,
      setItem(key, value) { if (blocked) throw transportError; storage.set(key, value); },
      removeItem: key => storage.delete(key),
    },
    fetch: async (url, options) => {
      calls.push({ url, method: options.method, auth: options.headers.Authorization, ...JSON.parse(options.body) });
      const result = responses.shift();
      if (result instanceof Error) throw result;
      return { ok: !!result, json: async () => ({ result }) };
    },
    $: get, views: { account }, show: noop, toTop: noop, esc: String, avatarHTML: () => '',
    firstName: () => 'Test', loadProfile: noop, loadMine: async () => {}, loadMineOnce: async () => {},
    renderMine: noop, renderAccountLink: noop, clearAccountPacts: noop, minePacts: () => [],
    route: noop, routeToken: 1, pendingLink: null, profileAsk: null, profileFor: null, mineOnce: null, pactSession: 0,
  };
  const api = vm.runInNewContext([
    "'use strict';",
    between('function syncUser()', 'function clearAccountPacts()'),
    between('async function signOutPacts()', 'let profileFor ='),
    between('async function signInWith(kind)', 'const warmUp ='),
    between('let accountCall =', '/* ---------- Clock and router'),
    '({ claimGuestPacts, moveStatus, showAccount, signInWith, emailSignIn, signInError, signOutPacts })',
  ].join('\n'), context);
  return { ...api, calls, auth, get, account, storage };
}

test('a lost first response retries with the same proof in memory. Only a receipt is stored', async () => {
  const h = harness({ responses: [transportError, completed] });
  await h.claimGuestPacts(proof);
  assert.deepEqual([...h.storage], [[receiptKey, transferId]]);
  assert.match(h.moveStatus('owner'), /Retry transfer/);
  assert.equal(h.moveStatus('other'), '');
  await h.showAccount();
  await h.get('retry-move').fire();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls[0].data, { guestToken: proof, transferId });
  assert.deepEqual(h.calls[1].data, h.calls[0].data);
  assert.equal(h.calls[0].auth, 'Bearer synthetic-owner-proof');
  assert.equal(h.calls[0].method, 'POST');
  assert.equal(h.moveStatus('owner'), '');
  assert.equal(h.storage.size, 0);
});

test('a failed sign-out preserves the proof needed when the first transfer never reached the server', async () => {
  const h = harness({
    responses: [transportError, completed],
    authApi: { async signOut() { throw transportError; } },
  });
  await h.claimGuestPacts(proof);
  await assert.rejects(h.signOutPacts(), transportError);
  assert.match(h.moveStatus('owner'), /Retry transfer/);
  await h.claimGuestPacts();
  assert.deepEqual(h.calls[1].data, { transferId, guestToken: proof });
  assert.equal(h.moveStatus('owner'), '');
});

test('a partial move resumes by receipt after reload without keeping or replaying the guest token', async () => {
  const first = harness({ responses: [more, transportError] });
  await first.claimGuestPacts(proof);
  assert.equal(first.calls.length, 2);
  assert.deepEqual(first.calls[1].data, { transferId });
  assert.match(first.moveStatus('owner'), /Retry transfer/);
  const next = harness({ storage: first.storage, responses: [completed] });
  await next.claimGuestPacts();
  assert.deepEqual(next.calls[0].data, { transferId });
  assert.equal(next.moveStatus('owner'), '');
  assert.equal(next.storage.size, 0);
});

test('skipped signatures require review across reloads instead of another automatic transfer', async () => {
  // The server returns complete=false on a terminal collision.
  const conflict = { ...completed, complete: false, skipped: ['two'] };
  const first = harness({ responses: [more, conflict] });
  await first.claimGuestPacts(proof);
  assert.match(first.moveStatus('owner'), /review/i);
  assert.doesNotMatch(first.moveStatus('owner'), /Retry transfer/);
  assert.deepEqual([...first.storage], [[receiptKey, 'review:' + transferId]]);
  const next = harness({ storage: first.storage });
  assert.match(next.moveStatus('owner'), /review/i);
  assert.equal(next.moveStatus('other'), '');
  await next.claimGuestPacts();
  assert.equal(next.calls.length, 0);
});

test('an unconfirmed or mismatched response never loses the original proof or reports success', async () => {
  for (const invalid of [
    { moved: [], skipped: [] },
    { ...completed, transferId: 'different' },
    { ...completed, complete: undefined },
    { ...completed, hasMore: undefined },
    { ...completed, moved: null },
    { ...completed, skipped: null },
  ]) {
    const h = harness({ responses: [invalid, completed] });
    await h.claimGuestPacts(proof);
    assert.match(h.moveStatus('owner'), /Retry transfer/, JSON.stringify(invalid));
    await h.claimGuestPacts();
    assert.deepEqual(h.calls[1].data, { transferId, guestToken: proof });
  }
});

test('batch limit remains retryable, including when tab storage is unavailable', async () => {
  const h = harness({ blocked: true, responses: [...Array(8).fill(more), completed] });
  await h.claimGuestPacts(proof);
  assert.equal(h.calls.length, 8);
  assert.match(h.moveStatus('owner'), /Retry transfer/);
  await h.claimGuestPacts();
  assert.deepEqual(h.calls[8].data, { transferId });
  assert.equal(h.storage.size, 0);
  assert.equal(h.moveStatus('owner'), '');
});

test('a double retry or account change while awaiting the destination token cannot send as another user', async () => {
  let release;
  const user = destination();
  user.getIdToken = () => new Promise(resolve => { release = resolve; });
  const h = harness({ user });
  const first = h.claimGuestPacts(proof);
  await h.claimGuestPacts();
  assert.match(h.moveStatus('owner'), /Moving/);
  h.auth.currentUser = { ...destination(), uid: 'other' };
  release('expired');
  await first;
  await h.claimGuestPacts();
  assert.equal(h.calls.length, 0);
  assert.equal(h.moveStatus('other'), '');
});

test('Google and Apple collisions claim the original guest after sign-in, never before', async () => {
  for (const kind of ['google', 'apple']) {
    class Provider {
      addScope() {}
      static credentialFromError() { return 'synthetic-credential'; }
    }
    const h = harness({ user: guest(), responses: [completed], authApi: {
      GoogleAuthProvider: Provider, OAuthProvider: Provider,
      async linkWithPopup() { throw { code: 'auth/credential-already-in-use' }; },
      async signInWithCredential(auth, credential) {
        assert.equal(credential, 'synthetic-credential');
        assert.equal(h.calls.length, 0);
        auth.currentUser = destination();
      },
    } });
    await h.signInWith(kind);
    assert.deepEqual(h.calls[0].data, { guestToken: proof, transferId });
    assert.equal(h.moveStatus('owner'), '');
  }
});

test('failed sign-in keeps the guest, restores the controls and never attempts a transfer', async () => {
  const user = guest();
  const h = harness({ user, authApi: {
    GoogleAuthProvider: class {},
    async linkWithPopup() { throw { code: 'auth/popup-blocked' }; },
    async signInWithEmailAndPassword() { throw { code: 'auth/invalid-credential' }; },
  } });
  await h.showAccount();
  await h.get('a-google').fire();
  assert.match(h.get('a-err').textContent, /blocked/i);
  assert.equal(h.get('a-google').disabled, false);
  assert.equal(h.get('a-apple').disabled, false);
  assert.equal(h.signInError({ code: 'auth/popup-closed-by-user' }), '');
  await assert.rejects(h.emailSignIn('person@example.invalid', 'invalid', false), { code: 'auth/invalid-credential' });
  assert.equal(h.auth.currentUser, user);
  assert.equal(h.storage.size, 0);
  assert.equal(h.calls.length, 0);
});

test('existing email account receives guest pacts after normalized email sign-in', async () => {
  const h = harness({ user: guest(), responses: [completed], authApi: {
    EmailAuthProvider: { credential: () => ({}) },
    async linkWithCredential() { throw { code: 'auth/email-already-in-use' }; },
    async signInWithEmailAndPassword(auth, email) {
      assert.equal(email, 'owner@example.invalid');
      auth.currentUser = destination();
    },
  } });
  assert.equal(await h.emailSignIn(' OWNER@Example.invalid ', 'synthetic', true), false);
  assert.equal(h.calls[0].data.guestToken, proof);
});

test('verification delivery failure shows an honest message and enables resend until it succeeds', async () => {
  let attempts = 0;
  const h = harness({ user: null, authApi: {
    async createUserWithEmailAndPassword(auth) {
      auth.currentUser = destination();
      return { user: auth.currentUser };
    },
    async sendEmailVerification(user) {
      assert.equal(user.uid, 'owner');
      if (++attempts < 3) throw transportError;
    },
  } });
  await h.showAccount();
  h.get('a-em').value = 'owner@example.invalid';
  h.get('a-pass').value = 'synthetic';
  await h.get('a-new').fire();
  await h.showAccount();
  assert.match(h.account.innerHTML, /couldn’t send your verification email/i);
  assert.doesNotMatch(h.account.innerHTML, /We sent a link/);
  assert.match(h.account.innerHTML, /id="resend-verify"/);
  const resend = h.get('resend-verify');
  await resend.fire();
  assert.equal(resend.disabled, false);
  assert.match(h.get('verify-note').textContent, /try again/i);
  await resend.fire();
  assert.equal(resend.disabled, true);
  assert.match(h.get('verify-note').textContent, /Verification email sent/);
  h.auth.currentUser.emailVerified = true;
  await h.showAccount();
  assert.doesNotMatch(h.account.innerHTML, /id="resend-verify"/);
});

function pactHarness() {
  const writes = [], suggestions = [], records = [], { get } = controls();
  const user = destination();
  const cloud = { uid: user.uid, on: true, fb: { auth: { currentUser: user } } };
  const db = { pacts: {}, me: {} };
  const fixture = {
    v: 1, id: 'abcdefgh12', t: 'Read outdoors', r: 'Read for ten minutes', g: 'Try a book',
    n: 7, c: 'Wash dishes', a: 'doc', l: 'paper', vis: 'link',
    p: [['Synthetic signer', 123, 'syntheticSignature']], b: [], e: [],
  };
  const context = {
    $: get, db, cloud, ready: Promise.resolve(true), pactSession: 1,
    routeToken: 1, STARTS: { tonight: () => 1 }, renderSetup: noop, show: noop, toTop: noop,
    MAX_PEOPLE: 10, PRESETS: [], ART: {}, SHARED_ACCOUNTS: true,
    PACTS_COL: 'signedPacts', SUGGEST_COL: 'suggestions', USER_PACTS: 'signedPacts',
    writer: async () => ({ fs: 'db', F: {
      doc: (...path) => path.join('/'),
      serverTimestamp: () => 555,
      writeBatch: () => ({ set: (path, data) => writes.push({ path, data }), commit: async () => {} }),
      setDoc: (path, data) => suggestions.push({ path, data }),
    } }),
    readContract: async () => ({ pact: writes[0].data, slots: [] }),
    readRecord: async id => { records.push(id); return { breaks: [], ends: [] }; },
  };
  const api = vm.runInNewContext([
    "'use strict';",
    between('function clean(o)', 'function merge('),
    between('const pactSessionIsCurrent =', '// The emulator answers'),
    between('async function cloudFetch(', 'async function loadSuggested()'),
    between('let draft = null, setupPad = null;', 'async function showChange('),
    'function wire(d) {',
    between("if ($('s-suggest'))", "$('o-n').addEventListener"),
    '}',
    '({ clean, createPact, suggestPact, cloudFetch, wire, showSetup, getDraft: () => draft })',
  ].join('\n'), context);
  return { ...api, get, cloud, db, fixture, writes, suggestions, records };
}

test('fresh and copied drafts both require a new affirmative opt-in before suggestion', async () => {
  const h = pactHarness();
  await h.showSetup('own', null, 1);
  assert.equal(h.getDraft().suggest, false);
  h.db.pacts.copy = { ...h.fixture, p: [h.fixture.p[0]], vis: 'private', suggest: true };
  await h.showSetup(null, 'copy', 1);
  assert.equal(h.getDraft().t, h.fixture.t);
  assert.equal(h.getDraft().vis, 'private');
  assert.equal(h.getDraft().suggest, false);
});

test('the private control revokes an existing opt-in, blocks it while private and never restores it implicitly', () => {
  const h = pactHarness();
  const draft = { vis: 'link', suggest: false };
  h.wire(draft);
  const suggest = h.get('s-suggest'), privacy = h.get('s-private');
  suggest.checked = true; suggest.fire('change');
  assert.equal(draft.suggest, true);
  privacy.checked = true; privacy.fire('change');
  assert.equal(suggest.disabled, true);
  assert.equal(suggest.checked, false);
  assert.equal(draft.suggest, false);
  suggest.checked = true; suggest.fire('change');
  assert.equal(draft.suggest, false);
  privacy.checked = false; privacy.fire('change');
  assert.equal(suggest.disabled, false);
  assert.equal(draft.suggest, false);
});

test('private or unapproved pacts cannot produce community suggestions, even with stale draft flags', async () => {
  for (const variant of [{}, { suggest: 'true' }, { suggest: false }, { vis: 'private', suggest: true }]) {
    const h = pactHarness();
    const input = { ...h.fixture, ...variant };
    assert.equal(h.clean(input).suggest, false);
    const saved = await h.createPact(input);
    assert.equal(h.writes[0].data.suggest, false);
    assert.equal(saved.suggest, false);
    await h.suggestPact(input);
    assert.deepEqual(h.suggestions, []);
  }
});

test('an opted-in public pact suggests only its terms, with no signer or history fields', async () => {
  const h = pactHarness();
  const saved = await h.createPact({ ...h.fixture, suggest: true });
  assert.equal(saved.suggest, true);
  await h.suggestPact(saved);
  assert.equal(h.suggestions.length, 1);
  assert.deepEqual(plain(h.suggestions[0].data), {
    t: h.fixture.t, r: h.fixture.r, g: h.fixture.g, c: h.fixture.c, n: 7, a: 'doc', l: 'paper',
    solo: true, status: 'pending', at: 555,
  });
});

test('a private pact from another owner is rejected before reading its record or populating the account cache', async () => {
  const h = pactHarness();
  h.writes.push({ data: { vis: 'private', by: 'different-account', names: ['Synthetic signer'] } });
  await assert.rejects(h.cloudFetch('p2-abcdefgh12'), { status: 403 });
  assert.equal(h.records.length, 0);
  assert.deepEqual(h.db.pacts, {});
});
