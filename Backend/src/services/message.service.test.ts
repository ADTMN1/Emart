import assert from 'node:assert/strict';
import test from 'node:test';

import { MessageService } from './message.service';
import { ForbiddenError, NotFoundError, ValidationError } from '../utils/errors';

/**
 * Unit tests for Admin ↔ Seller messaging (Phase 7). The service takes an
 * injectable Prisma client plus a fake seller-auth helper and a fake
 * notification service, so every test runs fully in memory — no database.
 */

interface NotificationCall {
  userId: string;
  type: string;
  title: string;
  body?: string;
  orderId?: string;
  conversationId?: string;
  messageId?: string;
}

interface AppFixture {
  prisma: any;
  notifications: { calls: NotificationCall[] };
  sellers: { userId: string; profileId: string; storeName: string; status: string }[];
  admins: string[];
}

function makeApp() {
  const fixture: AppFixture = {
    prisma: null as any,
    notifications: { calls: [] },
    sellers: [],
    admins: [],
  };

  const orders: any[] = [];
  const profiles: any[] = [];
  const users: any[] = [];
  const conversations: any[] = [];
  const messages: any[] = [];
  let nextId = 1;

  function matches(row: any, where: any): boolean {
    for (const [key, value] of Object.entries(where || {})) {
      if (key === 'orderId_sellerId') {
        const { orderId, sellerId } = value as any;
        if (row.orderId !== orderId || row.sellerId !== sellerId) return false;
        continue;
      }
      if (value === null) {
        if ((row[key] ?? null) !== null) return false;
        continue;
      }
      if (value && typeof value === 'object') {
        if ('in' in value) {
          if (!(value as any).in.includes(row[key])) return false;
          continue;
        }
        if ('not' in value) {
          if (row[key] === (value as any).not) return false;
          continue;
        }
      }
      if (row[key] !== value) return false;
    }
    return true;
  }

  function buildConversationRow(c: any) {
    const seller = profiles.find((p) => p.id === c.sellerId);
    const itsMessages = messages
      .filter((m) => m.conversationId === c.id)
      .sort((a, b) => b.createdAt - a.createdAt);
    const order = orders.find((o) => o.id === c.orderId);
    return {
      ...c,
      seller: seller ? { id: seller.id, storeName: seller.storeName } : null,
      messages: itsMessages.slice(0, 1).map((m) => ({
        id: m.id,
        body: m.body,
        senderUserId: m.senderUserId,
        sender: { role: users.find((u) => u.id === m.senderUserId)?.role || 'CUSTOMER' },
        createdAt: m.createdAt,
        attachments: m.attachments ?? null,
      })),
      order: order ? { id: order.id, orderNumber: order.orderNumber, status: order.status } : null,
    };
  }

  function withIncludes(c: any) {
    const seller = profiles.find((p) => p.id === c.sellerId);
    const order = orders.find((o) => o.id === c.orderId);
    return {
      ...c,
      seller: seller
        ? { id: seller.id, userId: seller.userId, storeName: seller.storeName }
        : null,
      order: order ? { id: order.id, orderNumber: order.orderNumber, status: order.status } : null,
    };
  }

  // In-memory notifications table, so tests can assert the read-state coupling
  // between messages and their MESSAGE notifications.
  const notificationRows: any[] = [];

  fixture.prisma = {
    order: {
      findUnique: async ({ where }: any) => orders.find((o) => o.id === where.id) || null,
    },
    sellerProfile: {
      findUnique: async ({ where }: any) => {
        if (where.id) return profiles.find((p) => p.id === where.id) || null;
        if (where.userId) return profiles.find((p) => p.userId === where.userId) || null;
        return null;
      },
      findMany: async ({ where }: any) =>
        profiles.filter((p) => (where.id?.in ? where.id.in.includes(p.id) : true) && (!where.status || p.status === where.status)),
    },
    conversation: {
      findUnique: async ({ where }: any) => {
        if (where.id) return conversations.find((c) => c.id === where.id) ? withIncludes(conversations.find((c) => c.id === where.id)) : null;
        if (where.orderId_sellerId) {
          const { orderId, sellerId } = where.orderId_sellerId;
          const found = conversations.find((c) => c.orderId === orderId && c.sellerId === sellerId);
          return found ? withIncludes(found) : null;
        }
        return null;
      },
      findFirst: async ({ where }: any) => {
        const found = conversations.find((c) => matches(c, where));
        return found ? withIncludes(found) : null;
      },
      findUniqueOrThrow: async ({ where, include }: any) => {
        const found = conversations.find((c) => c.id === where.id);
        if (!found) throw new NotFoundError('Conversation not found.');
        const row = withIncludes(found);
        if (include?.messages) {
          row.messages = messages
            .filter((m) => m.conversationId === found.id)
            .sort((a, b) => a.createdAt - b.createdAt)
            .map((m) => ({
              ...m,
              sender: { role: users.find((u) => u.id === m.senderUserId)?.role || 'CUSTOMER' },
            }));
        }
        return row;
      },
      findMany: async ({ where, skip = 0, take }: any) => {
        let rows = conversations.filter((c) => matches(c, where)).map(buildConversationRow);
        rows = rows.sort((a, b) => b.updatedAt - a.updatedAt);
        if (take !== undefined) rows = rows.slice(skip, skip + take);
        return rows;
      },
      create: async ({ data }: any) => {
        const id = `c${nextId++}`;
        const row = { id, ...data, createdAt: new Date(Date.now() + nextId), updatedAt: new Date(Date.now() + nextId) };
        conversations.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = conversations.find((c) => c.id === where.id);
        Object.assign(row, data);
        if (data.updatedAt instanceof Date) {
          row.updatedAt = new Date(Math.max(data.updatedAt.getTime(), row.updatedAt.getTime() + 1));
        }
        return row;
      },
      count: async ({ where }: any) => conversations.filter((c) => matches(c, where)).length,
    },
    message: {
      findMany: async ({ where, orderBy }: any) => {
        let rows = messages.filter((m) => matches(m, where));
        if (orderBy?.createdAt === 'asc') rows = [...rows].sort((a, b) => a.createdAt - b.createdAt);
        return rows;
      },
      create: async ({ data }: any) => {
        const id = `m${nextId++}`;
        const row = { id, createdAt: new Date(Date.now() + nextId), readAt: null, ...data };
        messages.push(row);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const target = messages.filter((m) => matches(m, where));
        for (const m of target) m.readAt = data.readAt ?? m.readAt;
        return { count: target.length };
      },
      groupBy: async ({ where }: any) => {
        const counts = new Map<string, number>();
        for (const m of messages) {
          if (!matches(m, where)) continue;
          counts.set(m.conversationId, (counts.get(m.conversationId) || 0) + 1);
        }
        return [...counts.entries()].map(([conversationId, count]) => ({
          conversationId,
          _count: { _all: count },
        }));
      },
    },
    notification: {
      updateMany: async ({ where, data }: any) => {
        const target = notificationRows.filter((n) => matches(n, where));
        for (const n of target) {
          for (const [k, v] of Object.entries(data)) {
            if (v !== undefined) n[k] = v;
          }
        }
        return { count: target.length };
      },
      findMany: async ({ where }: any) => notificationRows.filter((n) => matches(n, where)),
      findFirst: async ({ where }: any) => notificationRows.find((n) => matches(n, where)) || null,
      findUnique: async ({ where }: any) => notificationRows.find((n) => n.id === where.id) || null,
      create: async ({ data }: any) => {
        const row = { id: `n${nextId++}`, readAt: null, requestStatus: null, ...data };
        notificationRows.push(row);
        return row;
      },
    },
    user: {
      findMany: async ({ where }: any) => {
        if (where.id?.in) return users.filter((u) => (where.id.in as string[]).includes(u.id));
        if (where.role) return users.filter((u) => u.role === where.role);
        return [];
      },
    },
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(fixture.prisma),
    $executeRaw: async () => 0,
  };

  const sellerAuth = {
    requireApprovedSeller: async (userId: string) => {
      const entry = fixture.sellers.find((s) => s.userId === userId);
      if (!entry) throw new NotFoundError('Seller profile not found.');
      const row = profiles.find((p) => p.id === entry.profileId);
      if (!row) throw new NotFoundError('Seller profile not found.');
      if (row.status !== 'APPROVED') throw new ForbiddenError('Seller account is not active.');
      return { id: entry.profileId, userId, storeName: row.storeName, status: row.status };
    },
  };

  const notifications = {
    calls: fixture.notifications.calls,
    create: async (input: NotificationCall) => {
      fixture.notifications.calls.push(input);
      return { id: 'n1', ...input };
    },
  };

  const service = new MessageService(fixture.prisma, notifications as any, sellerAuth);

  return {
    fixture,
    service,
    seed: {
      order(o: any) {
        orders.push({ status: 'PENDING', ...o });
      },
      profile(p: any) {
        profiles.push(p);
      },
      user(u: any) {
        users.push(u);
      },
      conversation(c: any) {
        conversations.push({ createdAt: new Date(), updatedAt: new Date(), ...c });
      },
      message(m: any) {
        messages.push({ readAt: null, createdAt: new Date(Date.now() + nextId++), ...m });
      },
      seller(profileId: string, userId: string, status = 'APPROVED') {
        return { profileId, userId, storeName: `Store ${profileId}`, status };
      },
      notification(n: any) {
        notificationRows.push({ readAt: null, requestStatus: null, ...n });
        return n;
      },
    },
    notifications: notificationRows,
  };
}

test('listOrderConversations: missing order -> NotFoundError (404)', async () => {
  const { service } = makeApp();
  await assert.rejects(() => service.listOrderConversations('admin1', 'missing'), NotFoundError);
});

test('listOrderConversations: returns distinct sellers, conversations and admin unread counts', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-10025', items: [{ product: { sellerId: 's1' } }, { product: { sellerId: 's1' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.user({ id: 'admin1', role: 'ADMIN' });
  seed.user({ id: 'seller-user-1', role: 'CUSTOMER' });
  seed.user({ id: 'admin2', role: 'ADMIN' });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  seed.message({ id: 'm1', conversationId: 'conv1', senderUserId: 'seller-user-1', body: 'hi', readAt: null });

  const res = await service.listOrderConversations('admin1', 'o1');
  assert.equal(res.order.orderNumber, 'EM-10025');
  assert.equal(res.sellers.length, 1);
  assert.equal(res.sellers[0].storeName, 'ABC Store');
  assert.equal(res.conversations.length, 1);
  assert.equal(res.conversations[0].unreadCount, 1);
  assert.equal(res.conversations[0].lastMessage.body, 'hi');
});

test('getOrCreateConversation: seller not on the order -> ForbiddenError (403)', async () => {
  const app = makeApp();
  const { seed, service } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.profile({ id: 's2', userId: 'seller-user-2', storeName: 'Other Store', status: 'APPROVED' });
  await assert.rejects(() => service.getOrCreateConversation('o1', 's2'), ForbiddenError);
});

test('getOrCreateConversation: non-APPROVED seller is rejected (403)', async () => {
  const app = makeApp();
  const { seed, service } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'SUSPENDED' });
  await assert.rejects(() => service.getOrCreateConversation('o1', 's1'), ForbiddenError);
});

test('getOrCreateConversation: creates once, then reuses the same conversation (no duplicates)', async () => {
  const app = makeApp();
  const { seed, service } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });

  const first = await service.getOrCreateConversation('o1', 's1');
  const second = await service.getOrCreateConversation('o1', 's1');
  assert.equal(first.conversation.id, second.conversation.id);

  const res = await service.listOrderConversations('admin1', 'o1');
  assert.equal(res.conversations.length, 1, 'duplicate conversation must not be created');
});

test('one conversation per order+seller: two sellers get separate conversations', async () => {
  const app = makeApp();
  const { seed, service } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }, { product: { sellerId: 's2' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'Store A', status: 'APPROVED' });
  seed.profile({ id: 's2', userId: 'seller-user-2', storeName: 'Store B', status: 'APPROVED' });

  const a = await service.getOrCreateConversation('o1', 's1');
  const b = await service.getOrCreateConversation('o1', 's2');
  assert.notEqual(a.conversation.id, b.conversation.id);
  const res = await service.listOrderConversations('admin1', 'o1');
  assert.equal(res.sellers.length, 2);
  assert.equal(res.conversations.length, 2);
});

test('sendAdminMessage: rejects empty/whitespace body', async () => {
  const app = makeApp();
  const { seed, service } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  await assert.rejects(() => service.sendAdminMessage('admin1', 'conv1', '   '), ValidationError);
});

test('sendAdminMessage: creates message + seller notification', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-10025', items: [{ product: { sellerId: 's1' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });

  const msg = await service.sendAdminMessage('admin1', 'conv1', '  Please confirm availability  ');
  assert.equal(msg.body, 'Please confirm availability');
  assert.equal(msg.senderUserId, 'admin1');
  assert.equal(fixture.notifications.calls.length, 1);
  const n = fixture.notifications.calls[0];
  assert.equal(n.userId, 'seller-user-1');
  assert.equal(n.type, 'MESSAGE');
  assert.equal(n.title, 'New message from Marcari23 Admin');
  assert.equal(n.orderId, 'o1');
  assert.equal(n.conversationId, 'conv1');
  assert.equal(n.messageId, msg.id);
});

test('sendAdminMessage: conversation missing -> 404', async () => {
  const { service } = makeApp();
  await assert.rejects(() => service.sendAdminMessage('admin1', 'conv-missing', 'hello'), NotFoundError);
});

test('sendSellerReply: suspended seller denied (403)', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'SUSPENDED' });
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  fixture.sellers.push(seed.seller('s1', 'seller-user-1', 'SUSPENDED'));
  await assert.rejects(() => service.sendSellerReply('seller-user-1', 'conv1', 'hello'), ForbiddenError);
});

test('sendSellerReply: seller cannot reply in another seller\'s conversation (404)', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  fixture.sellers.push(seed.seller('s-a', 'seller-a'));
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's-b' } }] });
  seed.profile({ id: 's-b', userId: 'seller-b', storeName: 'Store B', status: 'APPROVED' });
  seed.conversation({ id: 'conv-b', orderId: 'o1', sellerId: 's-b' });
  await assert.rejects(() => service.sendSellerReply('seller-a', 'conv-b', 'hi'), NotFoundError);
});

test('sendSellerReply: notifies every ADMIN user', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  fixture.sellers.push(seed.seller('s1', 'seller-user-1'));
  seed.user({ id: 'admin1', role: 'ADMIN' });
  seed.user({ id: 'admin2', role: 'ADMIN' });
  seed.order({ id: 'o1', orderNumber: 'EM-10025', items: [{ product: { sellerId: 's1' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });

  const msg = await service.sendSellerReply('seller-user-1', 'conv1', 'Yes, available');
  assert.equal(msg.body, 'Yes, available');

  const adminNotifications = fixture.notifications.calls.filter((c) => c.type === 'MESSAGE');
  assert.equal(adminNotifications.length, 2);
  assert.deepEqual(
    adminNotifications.map((n) => n.userId).sort(),
    ['admin1', 'admin2'],
  );
  assert.equal(adminNotifications[0].title, 'New message from ABC Store');
});

test('seller cannot open another seller\'s conversation (404)', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  fixture.sellers.push(seed.seller('s-a', 'seller-a'));
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's-b' } }] });
  seed.profile({ id: 's-b', userId: 'seller-b', storeName: 'Store B', status: 'APPROVED' });
  seed.conversation({ id: 'conv-b', orderId: 'o1', sellerId: 's-b' });
  await assert.rejects(() => service.getSellerConversationMessages('seller-a', 'conv-b'), NotFoundError);
});

test('markRead: only marks messages from the other side, never your own', async () => {
  const app = makeApp();
  const { seed, service } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  seed.message({ id: 'm1', conversationId: 'conv1', senderUserId: 'seller-user-1', body: 'incoming', readAt: null });
  seed.message({ id: 'm2', conversationId: 'conv1', senderUserId: 'admin1', body: 'own', readAt: null });
  seed.message({ id: 'm3', conversationId: 'conv1', senderUserId: 'seller-user-1', body: 'alread-read', readAt: new Date() });

  const res = await service.markAdminConversationRead('admin1', 'conv1');
  assert.equal(res.updated, 1, 'only the unread incoming message is marked');
});

test('getAdminConversationMessages: enriches sender roles (admin vs seller)', async () => {
  const app = makeApp();
  const { seed, service } = app;
  seed.order({ id: 'o1', orderNumber: 'EM-10025', status: 'PENDING', items: [{ product: { sellerId: 's1' } }] });
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.user({ id: 'admin1', role: 'ADMIN' });
  seed.user({ id: 'seller-user-1', role: 'CUSTOMER' });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  seed.message({ id: 'm1', conversationId: 'conv1', senderUserId: 'seller-user-1', body: 'Yes available' });
  seed.message({ id: 'm2', conversationId: 'conv1', senderUserId: 'admin1', body: 'Thanks' });

  const res = await service.getAdminConversationMessages('admin1', 'conv1');
  assert.equal(res.order.orderNumber, 'EM-10025');
  assert.equal(res.seller.storeName, 'ABC Store');
  assert.equal(res.messages[0].senderRole, 'seller');
  assert.equal(res.messages[0].senderName, 'ABC Store');
  assert.equal(res.messages[1].senderRole, 'admin');
  assert.equal(res.messages[1].senderName, 'Marcari23 Admin');
});
// ---------------------------------------------------------------------------
// Phase 5 — reading a conversation must also clear its MESSAGE notifications.
//
// Opening a thread is the "I have seen this" gesture for the notifications that
// point at it. Before this coupling existed, the bell badge stayed lit after the
// seller had read the entire conversation.
// ---------------------------------------------------------------------------

test('markSellerConversationRead: marks the conversation MESSAGE notifications read', async () => {
  const app = makeApp();
  const { seed, service, fixture, notifications } = app;
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  fixture.sellers.push(seed.seller('s1', 'seller-user-1'));
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  seed.message({ id: 'm1', conversationId: 'conv1', senderUserId: 'admin1', body: 'hi', readAt: null });

  seed.notification({
    id: 'n1',
    userId: 'seller-user-1',
    type: 'MESSAGE',
    title: 'New message',
    supportConversationId: 'conv1',
    readAt: null,
  });

  const res = await service.markSellerConversationRead('seller-user-1', 'conv1');

  assert.equal(res.updated, 1, 'the unread incoming message is marked');
  assert.equal(res.notificationsUpdated, 1, 'its MESSAGE notification is marked too');
  assert.ok(notifications[0].readAt instanceof Date, 'notification readAt is set');
});

test('markSellerConversationRead: only clears notifications for THIS conversation', async () => {
  const app = makeApp();
  const { seed, service, fixture, notifications } = app;
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  fixture.sellers.push(seed.seller('s1', 'seller-user-1'));
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  seed.conversation({ id: 'conv2', orderId: 'o2', sellerId: 's1' });
  seed.message({ id: 'm1', conversationId: 'conv1', senderUserId: 'admin1', body: 'hi', readAt: null });

  seed.notification({ id: 'n1', userId: 'seller-user-1', type: 'MESSAGE', supportConversationId: 'conv1', readAt: null });
  seed.notification({ id: 'n2', userId: 'seller-user-1', type: 'MESSAGE', supportConversationId: 'conv2', readAt: null });

  const res = await service.markSellerConversationRead('seller-user-1', 'conv1');

  assert.equal(res.notificationsUpdated, 1, 'only the opened conversation clears');
  assert.equal(notifications.find((n) => n.id === 'n1').readAt instanceof Date, true);
  assert.equal(notifications.find((n) => n.id === 'n2').readAt, null, 'the other thread is untouched');
});

test('markSellerConversationRead: never marks another recipient notifications read', async () => {
  const app = makeApp();
  const { seed, service, fixture, notifications } = app;
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  fixture.sellers.push(seed.seller('s1', 'seller-user-1'));
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  seed.message({ id: 'm1', conversationId: 'conv1', senderUserId: 'admin1', body: 'hi', readAt: null });

  // Same conversation id, but addressed to a different user account.
  seed.notification({ id: 'n1', userId: 'seller-user-1', type: 'MESSAGE', supportConversationId: 'conv1', readAt: null });
  seed.notification({ id: 'n2', userId: 'somebody-else', type: 'MESSAGE', supportConversationId: 'conv1', readAt: null });

  const res = await service.markSellerConversationRead('seller-user-1', 'conv1');

  assert.equal(res.notificationsUpdated, 1, 'scoped to the caller');
  assert.equal(notifications.find((n) => n.id === 'n2').readAt, null, "another user's row is untouched");
});

test('markSellerConversationRead: leaves ORDER_REQUEST notifications unread', async () => {
  const app = makeApp();
  const { seed, service, fixture, notifications } = app;
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  fixture.sellers.push(seed.seller('s1', 'seller-user-1'));
  seed.order({ id: 'o1', orderNumber: 'EM-1', items: [{ product: { sellerId: 's1' } }] });
  seed.conversation({ id: 'conv1', orderId: 'o1', sellerId: 's1' });
  seed.message({ id: 'm1', conversationId: 'conv1', senderUserId: 'admin1', body: 'hi', readAt: null });

  // An ORDER_REQUEST is not a support message; reading a thread must not retire
  // a request, which is what the old readAt conflation used to cause.
  seed.notification({
    id: 'n1',
    userId: 'seller-user-1',
    type: 'ORDER_REQUEST',
    orderId: 'o1',
    requestStatus: 'PENDING',
    readAt: null,
  });

  const res = await service.markSellerConversationRead('seller-user-1', 'conv1');

  assert.equal(res.notificationsUpdated, 0, 'order requests are not conversation notifications');
  assert.equal(notifications[0].readAt, null, 'the pending request stays unread');
  assert.equal(notifications[0].requestStatus, 'PENDING', 'and stays PENDING');
});

test('sellerStartConversation: seller can contact admin directly and reuse the direct thread', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  fixture.sellers.push(seed.seller('s1', 'seller-user-1'));
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.user({ id: 'admin1', role: 'ADMIN' });

  const first = await service.sellerStartConversation('seller-user-1', {
    subject: 'Question about payouts',
    body: 'Hello, when are payouts processed?',
  });
  assert.equal(first.messages.length, 1);
  assert.equal(first.messages[0].body, 'Hello, when are payouts processed?');
  assert.equal(first.conversation.orderId ?? null, null);
  assert.equal(first.conversation.subject, 'Question about payouts');
  assert.equal(fixture.notifications.calls.length, 1);
  assert.equal(fixture.notifications.calls[0].conversationId, first.conversation.id);
  assert.equal(fixture.notifications.calls[0].orderId, undefined);

  const second = await service.sellerStartConversation('seller-user-1', { body: 'Following up' });
  assert.equal(second.conversation.id, first.conversation.id);
  assert.equal(second.messages.length, 2);

  const list = await service.listSellerConversations('seller-user-1');
  assert.equal(list.conversations.length, 1);
  assert.equal(list.conversations[0].kind, 'direct');
  assert.equal(list.conversations[0].subject, 'Question about payouts');
  assert.equal(list.conversations[0].lastMessage?.body, 'Following up');
});

test('sellerStartConversation: seller can start an order conversation on their own order only', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  fixture.sellers.push(seed.seller('s1', 'seller-user-1'));
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.order({ id: 'o1', orderNumber: 'EM-10025', items: [{ product: { sellerId: 's1' } }] });
  seed.order({ id: 'o2', orderNumber: 'EM-10026', items: [{ product: { sellerId: 's-other' } }] });
  seed.user({ id: 'admin1', role: 'ADMIN' });

  const thread = await service.sellerStartConversation('seller-user-1', {
    orderId: 'o1',
    body: 'Ready to ship',
  });
  assert.equal(thread.order?.orderNumber, 'EM-10025');
  assert.equal(fixture.notifications.calls[0].orderId, 'o1');

  await assert.rejects(
    () => service.sellerStartConversation('seller-user-1', { orderId: 'o2', body: 'Hello' }),
    ForbiddenError,
  );
});

test('attachment-only messages are allowed and exposed as guarded URLs', async () => {
  const app = makeApp();
  const { seed, service, fixture } = app;
  fixture.sellers.push(seed.seller('s1', 'seller-user-1'));
  seed.profile({ id: 's1', userId: 'seller-user-1', storeName: 'ABC Store', status: 'APPROVED' });
  seed.user({ id: 'admin1', role: 'ADMIN' });

  const stubStorage = {
    upload: async (_conversationId: string, file: Express.Multer.File) => ({
      id: 'att-1',
      name: file.originalname,
      mime: file.mimetype,
      size: file.buffer.length,
      path: 'conv/att-1-file.pdf',
    }),
    remove: async () => undefined,
    toResponse: (conversationId: string, a: any) => ({
      id: a.id,
      name: a.name,
      mime: a.mime,
      size: a.size,
      url: `/conversations/${conversationId}/attachments/${a.id}`,
    }),
    downloadUrl: (conversationId: string, attachmentId: string) =>
      `/conversations/${conversationId}/attachments/${attachmentId}`,
  };
  (service as any).attachments = stubStorage;

  const file = {
    originalname: 'invoice.pdf',
    mimetype: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  } as Express.Multer.File;

  const thread = await service.sellerStartConversation('seller-user-1', { files: [file] });
  assert.equal(thread.messages[0].body, '');
  assert.equal(thread.messages[0].attachments.length, 1);
  assert.equal(
    thread.messages[0].attachments[0].url,
    `/conversations/${thread.conversation.id}/attachments/att-1`,
  );
  assert.match(fixture.notifications.calls[0].body || '', /Sent an attachment: invoice.pdf/);

  const list = await service.listSellerConversations('seller-user-1');
  assert.equal(list.conversations[0].lastMessage?.attachmentCount, 1);
});
