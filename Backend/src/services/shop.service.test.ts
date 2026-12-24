import assert from 'node:assert/strict';
import test from 'node:test';

import { ShopService } from './shop.service';
import { NotFoundError } from '../utils/errors';

function makeDb(shopStatus = 'APPROVED') {
  const calls: any[] = [];
  const db: any = {
    sellerProfile: {
      findUnique: async ({ where }: any) => {
        calls.push({ model: 'sellerProfile', where });
        if (where.id !== 'seller-1') return null;
        return {
          id: 'seller-1',
          storeName: 'Test Store',
          storeDescription: 'Test description',
          logoUrl: 'https://cdn.test/logo.jpg',
          bannerUrl: null,
          status: shopStatus,
          createdAt: new Date('2026-01-01'),
        };
      },
    },
    product: {
      findMany: async (args: any) => {
        calls.push({ model: 'product.findMany', args });
        return [{ id: 'product-1', name: 'Item', sellerProfile: { id: 'seller-1', storeName: 'Test Store', logoUrl: 'https://cdn.test/logo.jpg' } }];
      },
      count: async ({ where }: any) => {
        calls.push({ model: 'product.count', where });
        return 5;
      },
    },
  };
  return { db, calls };
}

test('getShop: returns only approved shop profile and its available products', async () => {
  const { db, calls } = makeDb();
  const service = new ShopService(db);
  const result = await service.getShop('seller-1', 2, 2);

  assert.equal(result.shop.storeName, 'Test Store');
  assert.equal(result.shop.logoUrl, 'https://cdn.test/logo.jpg');
  assert.equal(result.products.length, 1);
  assert.deepEqual(result.pagination, { page: 2, limit: 2, total: 5, totalPages: 3 });

  const findMany = calls.find((c) => c.model === 'product.findMany')!;
  assert.deepEqual(findMany.args.where, { sellerId: 'seller-1', isAvailable: true });
  assert.equal(findMany.args.skip, 2);
  assert.equal(findMany.args.take, 2);
});

test('getShop: rejects unknown and non-approved shops', async () => {
  const { db } = makeDb('SUSPENDED');
  const service = new ShopService(db);
  await assert.rejects(() => service.getShop('seller-1'), NotFoundError);
  await assert.rejects(() => service.getShop('missing'), NotFoundError);
});
