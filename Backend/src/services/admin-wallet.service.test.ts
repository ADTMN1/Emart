import assert from 'node:assert/strict';
import test from 'node:test';

import { AdminWalletService } from './admin-wallet.service';
import { BadRequestError, NotFoundError } from '../utils/errors';

function makeApp(options?: { existingWallet?: boolean; active?: boolean }) {
  const profiles: any[] = [
    {
      id: 'seller-1',
      userId: 'user-1',
      storeName: 'Test Store',
      status: 'APPROVED',
      user: {
        id: 'user-1',
        email: 'seller@example.com',
        firstName: 'Test',
        lastName: 'Seller',
        role: 'SELLER',
        wallet: options?.existingWallet
          ? { id: 'wallet-1', userId: 'user-1', balance: 50, currency: 'USD', isActive: options?.active ?? true }
          : null,
      },
    },
  ];
  const wallets: any[] = options?.existingWallet
    ? [{ id: 'wallet-1', userId: 'user-1', balance: 50, currency: 'USD', isActive: options?.active ?? true }]
    : [];
  const transactions: any[] = [];
  let nextId = 2;

  const withCurrentWallet = (profile: any) => ({
    ...profile,
    user: {
      ...profile.user,
      wallet: wallets.find((w) => w.userId === profile.userId) ?? null,
    },
  });

  const prisma = {
    sellerProfile: {
      findMany: async () => profiles.map((p) => withCurrentWallet(p)),
      findUnique: async ({ where }: any) => {
        const profile = profiles.find((p) => p.id === where.id);
        return profile ? withCurrentWallet(profile) : null;
      },
    },
    wallet: {
      findUnique: async ({ where }: any) => {
        const row = where.id
          ? wallets.find((w) => w.id === where.id)
          : wallets.find((w) => w.userId === where.userId);
        return row ? { ...row } : null;
      },
      create: async ({ data }: any) => {
        const row = { id: `wallet-${nextId++}`, ...data };
        wallets.push(row);
        return { ...row };
      },
      update: async ({ where, data }: any) => {
        const row = wallets.find((w) => w.id === where.id);
        if (!row) throw new Error('wallet not found');
        Object.assign(row, data);
        return { ...row };
      },
    },
    walletTransaction: {
      create: async ({ data }: any) => {
        const row = { id: `tx-${nextId++}`, ...data };
        transactions.push(row);
        return { ...row };
      },
    },
    $transaction: async (fn: any) => fn(prisma),
  };

  const walletsService = {
    getWallet: async (userId: string) => {
      let wallet = wallets.find((w) => w.userId === userId);
      if (!wallet) {
        wallet = { id: `wallet-${nextId++}`, userId, balance: 0, currency: 'USD', isActive: true };
        wallets.push(wallet);
      }
      return { ...wallet };
    },
  };

  return { service: new AdminWalletService(prisma as any, walletsService as any), wallets, transactions, profiles };
}

test('listSellerWallets: reports missing wallet then provisions one on demand', async () => {
  const { service, wallets } = makeApp();
  const before = await service.getSellerWallet('seller-1');
  assert.equal(before.hasWallet, false);
  assert.equal(before.wallet.balance, 0);
  assert.equal(wallets.length, 1);

  const listed = await service.listSellerWallets();
  assert.equal(listed.total, 1);
  assert.equal(listed.sellers[0].hasWallet, true);
  assert.equal(listed.sellers[0].storeName, 'Test Store');
});

test('adjustSellerBalance: ADD credits the wallet and records an ADJUSTMENT transaction', async () => {
  const { service, transactions } = makeApp({ existingWallet: true });
  const result = await service.adjustSellerBalance('seller-1', 25.5, 'ADD', 'Payout correction', 'admin-1');

  assert.equal(result.wallet.balance, 75.5);
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0].type, 'ADJUSTMENT');
  assert.equal(transactions[0].amount, 25.5);
  assert.equal(transactions[0].balanceBefore, 50);
  assert.equal(transactions[0].balanceAfter, 75.5);
  assert.equal(transactions[0].status, 'COMPLETED');
  assert.match(transactions[0].notes, /Payout correction \(by admin admin-1\)/);
});

test('adjustSellerBalance: DEDUCT debits the wallet and rejects insufficient funds', async () => {
  const { service, wallets, transactions } = makeApp({ existingWallet: true });
  const result = await service.adjustSellerBalance('seller-1', 20, 'DEDUCT', 'Fee chargeback', 'admin-1');
  assert.equal(result.wallet.balance, 30);
  assert.equal(transactions[0].balanceAfter, 30);

  await assert.rejects(
    () => service.adjustSellerBalance('seller-1', 100, 'DEDUCT', 'Too large', 'admin-1'),
    (err: any) => err instanceof BadRequestError && /Insufficient balance/.test(err.message),
  );
  assert.equal(wallets[0].balance, 30);
  assert.equal(transactions.length, 1);
});

test('adjustSellerBalance: rejects unknown seller, invalid amount and inactive wallet', async () => {
  const { service } = makeApp({ existingWallet: true, active: false });
  await assert.rejects(
    () => service.adjustSellerBalance('missing', 10, 'ADD', 'Reason', 'admin-1'),
    (err: any) => err instanceof NotFoundError,
  );
  await assert.rejects(
    () => service.adjustSellerBalance('seller-1', 0, 'ADD', 'Reason', 'admin-1'),
    (err: any) => err instanceof BadRequestError,
  );
  await assert.rejects(
    () => service.adjustSellerBalance('seller-1', 10, 'ADD', 'Reason', 'admin-1'),
    (err: any) => err instanceof BadRequestError && /not active/.test(err.message),
  );
});
