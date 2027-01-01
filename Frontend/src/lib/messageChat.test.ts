import assert from 'node:assert/strict';
import test from 'node:test';
import type { ThreadMessage, ThreadPayload } from './api';
import {
  applySentToSummaries,
  createMessagePoller,
  createOptimisticMessage,
  mergeSentIntoThread,
  mergeVisibleMessages,
  normalizeActiveUnread,
  sameSummaries,
  sameThreadData,
} from './messageChat';

const makeMessage = (overrides: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id: 'm1',
  body: 'Hello',
  senderUserId: 'u1',
  senderRole: 'seller',
  senderName: 'Seller',
  readAt: null,
  createdAt: '2026-01-01T10:00:00.000Z',
  ...overrides,
});

const makeThread = (overrides: Partial<ThreadPayload> = {}): ThreadPayload => ({
  conversation: {
    id: 'c1',
    subject: 'Order question',
    updatedAt: '2026-01-01T10:00:00.000Z',
  } as ThreadPayload['conversation'],
  order: { id: 'o1', orderNumber: 'ORD-1', status: 'pending' } as ThreadPayload['order'],
  seller: { id: 's1', storeName: 'Shop One' } as ThreadPayload['seller'],
  messages: [makeMessage()],
  unreadCount: 0,
  ...overrides,
});

test('sameThreadData skips identical polls even when unreadCount changes', () => {
  const prev = makeThread({ unreadCount: 3 });
  const next = makeThread({ unreadCount: 0 });
  assert.equal(sameThreadData(prev, next), true);
  assert.equal(sameThreadData(null, next), false);
});

test('sameThreadData detects new messages, read receipts, edits, and context changes', () => {
  const base = makeThread();

  assert.equal(
    sameThreadData(base, makeThread({ messages: [makeMessage(), makeMessage({ id: 'm2' })] })),
    false,
    'new message detected',
  );
  assert.equal(
    sameThreadData(
      base,
      makeThread({ messages: [makeMessage({ readAt: '2026-01-01T10:01:00.000Z' })] }),
    ),
    false,
    'read receipt change detected',
  );
  assert.equal(
    sameThreadData(base, makeThread({ messages: [makeMessage({ body: 'Changed' })] })),
    false,
    'body change detected',
  );
  assert.equal(
    sameThreadData(
      base,
      makeThread({
        messages: [
          makeMessage({
            attachments: [{ id: 'a1', name: 'a.pdf', mime: 'application/pdf', size: 10, url: '/u/a' }],
          }),
        ],
      }),
    ),
    false,
    'attachment list change detected',
  );
  assert.equal(
    sameThreadData(
      makeThread({
        messages: [
          makeMessage({
            attachments: [{ id: 'a1', name: 'a.pdf', mime: 'application/pdf', size: 10, url: '/u/a' }],
          }),
        ],
      }),
      makeThread({
        messages: [
          makeMessage({
            attachments: [{ id: 'a1', name: 'a.pdf', mime: 'application/pdf', size: 10, url: '/u/b' }],
          }),
        ],
      }),
    ),
    false,
    'attachment url change detected',
  );

  const diffOrder = makeThread({
    order: { ...base.order, status: 'shipped' } as ThreadPayload['order'],
  });
  assert.equal(sameThreadData(base, diffOrder), false, 'order status change detected');
});

test('sameSummaries compares previews, unread badges, and ordering', () => {
  const items = [
    {
      id: 'c1',
      unreadCount: 0,
      updatedAt: 't1',
      lastMessage: { id: 'm1', body: 'Hi', preview: 'Hi', createdAt: 't1' },
    },
    {
      id: 'c2',
      unreadCount: 2,
      updatedAt: 't2',
      lastMessage: { id: 'm2', body: 'Yo', preview: 'Yo', createdAt: 't2' },
    },
  ] as any;

  assert.equal(sameSummaries(items, items.map((c: any) => ({ ...c }))), true);
  assert.equal(
    sameSummaries(
      items,
      [{ ...items[0], unreadCount: 1 }, items[1]],
    ),
    false,
  );
  assert.equal(
    sameSummaries(
      items,
      [{ ...items[0], lastMessage: { ...items[0].lastMessage, preview: 'New' } }, items[1]],
    ),
    false,
  );
  assert.equal(sameSummaries(items, [items[1], items[0]]), false, 'reorder detected');
});

test('normalizeActiveUnread zeroes only the open visible conversation', () => {
  const list = [
    { id: 'c1', unreadCount: 4 },
    { id: 'c2', unreadCount: 2 },
  ] as any;

  assert.equal(normalizeActiveUnread(list, 'c1', false), list);
  assert.equal(normalizeActiveUnread(list, null, true), list);

  const result = normalizeActiveUnread(list, 'c1', true);
  assert.equal(result[0].unreadCount, 0);
  assert.equal(result[1].unreadCount, 2);
});

test('applySentToSummaries moves thread to top with accurate preview and direction', () => {
  const list = [
    { id: 'c2', unreadCount: 1, lastMessage: null },
    { id: 'c1', unreadCount: 0, lastMessage: null },
  ] as any;

  const sentText = makeMessage({ id: 'new', body: 'On it!', createdAt: '2026-01-02T00:00:00.000Z' });
  const adminView = applySentToSummaries(list, 'c1', sentText, false);
  assert.equal(adminView[0].id, 'c1');
  assert.equal(adminView[1].id, 'c2');
  assert.equal(adminView[0].unreadCount, 0, 'existing unread preserved');
  assert.equal(adminView[0].lastMessage.fromSeller, false);
  assert.equal(adminView[0].lastMessage.preview, 'On it!');

  const fileOnly = makeMessage({
    id: 'new2',
    body: '',
    attachments: [
      { id: 'a1', name: 'a.png', mime: 'image/png', size: 1, url: '/a.png' },
      { id: 'a2', name: 'b.png', mime: 'image/png', size: 1, url: '/b.png' },
    ],
  });
  const sellerView = applySentToSummaries(adminView, 'c2', fileOnly, true);
  assert.equal(sellerView[0].lastMessage.preview, 'Sent 2 attachments');
  assert.equal(sellerView[0].lastMessage.attachmentCount, 2);
  assert.equal(sellerView[0].lastMessage.fromSeller, true);

  assert.equal(applySentToSummaries(list, 'missing', sentText, false), list);
});

test('createOptimisticMessage + mergeVisibleMessages render instant bubbles and dedupe by id', () => {
  const file = new File(['abc'], 'note.txt', { type: 'text/plain' });
  const optimistic = createOptimisticMessage({
    tempId: 'temp-1',
    body: 'Sending this',
    files: [file],
    viewerRole: 'admin',
    createdAt: '2026-01-01T12:00:00.000Z',
    createBlobUrl: () => 'blob:mock-1',
  });

  assert.equal(optimistic.id, 'temp-1');
  assert.equal(optimistic.senderRole, 'admin');
  assert.equal(optimistic.isOwn, true);
  assert.equal(optimistic.readAt, null);
  assert.deepEqual(optimistic.attachments?.[0], {
    id: 'temp-1-att-0',
    name: 'note.txt',
    mime: 'text/plain',
    size: 3,
    url: 'blob:mock-1',
  });

  const serverMsg = makeMessage({ id: 'srv-1' });
  const confirmed = makeMessage({ id: 'srv-2', body: 'Confirmed' });
  const secondPending = makeMessage({ id: 'temp-2', body: 'Next' });

  const input = [serverMsg];
  assert.equal(mergeVisibleMessages(input, [], []), input, 'no extra items returns server array as-is');
  assert.deepEqual(
    mergeVisibleMessages([serverMsg], [confirmed, makeMessage({ id: 'srv-1' })], [optimistic, secondPending]).map(
      (m) => m.id,
    ),
    ['srv-1', 'srv-2', 'temp-1', 'temp-2'],
  );
});

test('mergeSentIntoThread dedupes by message id and guards conversation id', () => {
  const thread = makeThread({ messages: [makeMessage({ id: 'm1' })] });
  const sent = makeMessage({ id: 'm2' });

  assert.equal(mergeSentIntoThread(null, 'c1', sent), null);
  assert.equal(mergeSentIntoThread(thread, 'other-conv', sent), thread);
  assert.equal(mergeSentIntoThread(thread, 'c1', makeMessage({ id: 'm1' })), thread);
  assert.deepEqual(
    mergeSentIntoThread(thread, 'c1', sent)?.messages.map((m) => m.id),
    ['m1', 'm2'],
  );
});

interface PollerEnv {
  win: any;
  doc: any;
  intervalCount: () => number;
  fireInterval: () => void;
  setVisibility: (state: 'visible' | 'hidden') => void;
  fireVisibilityEventOnly: () => void;
  fireWindowEvent: (type: string) => void;
  listenerCount: (target: 'win' | 'doc', type: string) => number;
  restoreTimers: () => void;
}

function makePollerEnv(initialVisibility: 'visible' | 'hidden' = 'visible'): PollerEnv {
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const intervals = new Map<number, () => void>();
  let nextId = 0;
  let visibility = initialVisibility;

  (globalThis as any).setInterval = ((fn: () => void) => {
    const id = ++nextId;
    intervals.set(id, fn);
    return id as any;
  }) as any;
  (globalThis as any).clearInterval = ((id: any) => {
    intervals.delete(id);
  }) as any;

  const target = () => {
    const map = new Map<string, Set<() => void>>();
    return {
      addEventListener(type: string, fn: () => void) {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        map.get(type)?.delete(fn);
      },
      listenerCount(type: string) {
        return map.get(type)?.size ?? 0;
      },
      fire(type: string) {
        map.get(type)?.forEach((fn) => fn());
      },
    };
  };

  const winTarget = target();
  const docTarget = target();

  return {
    win: { addEventListener: winTarget.addEventListener, removeEventListener: winTarget.removeEventListener },
    doc: {
      get visibilityState() {
        return visibility;
      },
      addEventListener: docTarget.addEventListener,
      removeEventListener: docTarget.removeEventListener,
    },
    intervalCount: () => intervals.size,
    fireInterval: () => {
      for (const fn of [...intervals.values()]) fn();
    },
    setVisibility: (state) => {
      visibility = state;
      docTarget.fire('visibilitychange');
    },
    fireVisibilityEventOnly: () => docTarget.fire('visibilitychange'),
    fireWindowEvent: (type) => winTarget.fire(type),
    listenerCount: (which, type) =>
      which === 'win' ? winTarget.listenerCount(type) : docTarget.listenerCount(type),
    restoreTimers: () => {
      globalThis.setInterval = realSetInterval;
      globalThis.clearInterval = realClearInterval;
    },
  };
}

test('poller polls visible tab on interval, pauses when hidden, and refreshes immediately on return/focus', async () => {
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  const env = makePollerEnv();
  let calls = 0;
  const poller = createMessagePoller({
    refresh: () => {
      calls += 1;
    },
    intervalMs: 4000,
    win: env.win,
    doc: env.doc,
  });

  try {
    assert.equal(calls, 0, 'constructor does not double-fetch with page mount load');
    assert.equal(env.intervalCount(), 1);

    env.fireInterval();
    assert.equal(calls, 1);
    await flush();

    env.setVisibility('hidden');
    assert.equal(env.intervalCount(), 0, 'interval cleared while hidden');
    env.fireInterval();
    env.fireWindowEvent('focus');
    assert.equal(calls, 1, 'no requests while tab is hidden');

    env.setVisibility('visible');
    assert.equal(calls, 2, 'immediate refresh when returning to tab');
    assert.equal(env.intervalCount(), 1, 'interval restarted once');
    await flush();

    env.fireVisibilityEventOnly();
    assert.equal(calls, 2, 'duplicate visible events do not trigger extra fetches');

    env.fireWindowEvent('focus');
    assert.equal(calls, 3, 'window focus refreshes immediately');
  } finally {
    poller.stop();
    env.restoreTimers();
  }
});

test('poller never overlaps slow requests and survives rejected refreshes', async () => {
  const env = makePollerEnv();
  let resolvers: Array<() => void> = [];
  let rejecters: Array<(e: Error) => void> = [];
  let calls = 0;

  const poller = createMessagePoller({
    refresh: () =>
      new Promise<void>((resolve, reject) => {
        calls += 1;
        resolvers.push(resolve);
        rejecters.push(reject);
      }),
    intervalMs: 4000,
    win: env.win,
    doc: env.doc,
  });

  try {
    env.fireInterval();
    env.fireInterval();
    env.fireWindowEvent('focus');
    assert.equal(calls, 1, 'in-flight refresh blocks overlapping calls');

    resolvers[0]();
    await Promise.resolve();
    await Promise.resolve();

    env.fireInterval();
    assert.equal(calls, 2, 'next tick runs after previous refresh finishes');

    rejecters[1](new Error('network down'));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    env.fireInterval();
    assert.equal(calls, 3, 'polling recovers after a failed request');
    resolvers[2]();
  } finally {
    poller.stop();
    env.restoreTimers();
  }
});

test('poller mounted while hidden starts no interval; stop removes listeners and timers', () => {
  const hiddenEnv = makePollerEnv('hidden');
  let hiddenCalls = 0;
  const hiddenPoller = createMessagePoller({
    refresh: () => {
      hiddenCalls += 1;
    },
    intervalMs: 4000,
    win: hiddenEnv.win,
    doc: hiddenEnv.doc,
  });
  assert.equal(hiddenEnv.intervalCount(), 0);
  hiddenEnv.fireWindowEvent('focus');
  assert.equal(hiddenCalls, 0);
  hiddenPoller.stop();
  hiddenEnv.restoreTimers();

  const env = makePollerEnv();
  let calls = 0;
  const poller = createMessagePoller({
    refresh: () => {
      calls += 1;
    },
    intervalMs: 4000,
    win: env.win,
    doc: env.doc,
  });

  poller.start();
  assert.equal(calls, 1, 'explicit start() refreshes immediately');
  assert.equal(env.intervalCount(), 1);

  poller.stop();
  assert.equal(env.intervalCount(), 0);
  assert.equal(env.listenerCount('win', 'focus'), 0);
  assert.equal(env.listenerCount('doc', 'visibilitychange'), 0);

  env.fireWindowEvent('focus');
  env.setVisibility('visible');
  env.fireInterval();
  assert.equal(calls, 1, 'no requests after stop');
  env.restoreTimers();
});
