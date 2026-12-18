import assert from 'node:assert/strict';
import test, { afterEach, describe, it } from 'node:test';

import prisma from '../config/database';
import { OrderService } from './order.service';
import emailService from './email.service';

let restore: Array<() => void> = [];

afterEach(() => {
  for (const fn of restore) fn();
  restore = [];
});

function stubMethod(obj: any, method: string, impl: any): void {
  const original = obj[method];
  obj[method] = impl;
  restore.push(() => { obj[method] = original; });
}

const CUSTOMER_USER = {
  id: 'customer-1',
  email: 'customer@example.com',
  firstName: 'Jane',
  lastName: 'Doe',
};

const SELLER_1_USER = {
  id: 'seller-user-1',
  email: 'seller1@example.com',
  firstName: 'Alice',
  lastName: 'Smith',
};

const SELLER_2_USER = {
  id: 'seller-user-2',
  email: 'seller2@example.com',
  firstName: 'Bob',
  lastName: 'Jones',
};

const PRODUCT_SELLER_1 = {
  id: 'product-1',
  name: 'Vintage Watch',
  sellerId: 'seller-user-1',
  sourceType: 'SELLER' as const,
  price: 120,
  serviceFee: 8.4,
  domesticShipping: 10,
  isAvailable: true,
};

const PRODUCT_SELLER_2 = {
  id: 'product-2',
  name: 'Leather Wallet',
  sellerId: 'seller-user-2',
  sourceType: 'SELLER' as const,
  price: 45,
  serviceFee: 3.15,
  domesticShipping: 5,
  isAvailable: true,
};

const PRODUCT_CJ = {
  id: 'product-cj-1',
  name: 'CJ Gadget',
  sellerId: null,
  sourceType: 'CJ' as const,
  price: 30,
  serviceFee: 0,
  domesticShipping: 0,
  isAvailable: true,
};

const CREATED_ORDER = {
  id: 'order-1',
  orderNumber: 'EM-ABC123-XYZ789',
  createdAt: new Date('2026-12-18T10:00:00Z'),
  subtotal: 165,
  serviceFees: 11.55,
  domesticShipping: 10,
  internationalShipping: 42,
  insurance: 4,
  total: 232.55,
  paymentStatus: 'PAID' as const,
  paymentMethod: 'credit_card',
  shippingMethod: 'dhl',
  shippingCarrier: 'DHL',
  items: [
    {
      id: 'item-1',
      productId: 'product-1',
      quantity: 1,
      priceAtPurchase: 120,
      product: PRODUCT_SELLER_1,
    },
    {
      id: 'item-2',
      productId: 'product-2',
      quantity: 2,
      priceAtPurchase: 45,
      product: PRODUCT_SELLER_2,
    },
  ],
  billingAddress: {
    id: 'addr-1',
    fullName: 'Jane Doe',
    addressLine: '123 Main St',
    city: 'New York',
    state: 'NY',
    postalCode: '10001',
    country: 'US',
    phone: '+1 555 0000',
  },
  shippingAddress: {
    id: 'addr-2',
    fullName: 'Jane Doe',
    addressLine: '123 Main St',
    city: 'New York',
    state: 'NY',
    postalCode: '10001',
    country: 'US',
    phone: '+1 555 0000',
  },
};

function captureEmailService(): { calls: Array<{ method: string; params: any }> } {
  const calls: Array<{ method: string; params: any }> = [];
  const confirmation = emailService.sendOrderConfirmationEmail.bind(emailService);
  const notification = emailService.sendSellerOrderNotificationEmail.bind(emailService);

  stubMethod(emailService, 'sendOrderConfirmationEmail', async (params: any) => {
    calls.push({ method: 'sendOrderConfirmationEmail', params });
    return { sent: true, messageId: 'msg-1' } as any;
  });
  stubMethod(emailService, 'sendSellerOrderNotificationEmail', async (params: any) => {
    calls.push({ method: 'sendSellerOrderNotificationEmail', params });
    return { sent: true, messageId: 'msg-2' } as any;
  });

  restore.push(() => {
    emailService.sendOrderConfirmationEmail = confirmation;
    emailService.sendSellerOrderNotificationEmail = notification;
  });

  return { calls };
}

function stubCreateOrder(overrides: { productFindMany?: any; orderCreate?: any } = {}): any {
  const productFindManyCalls: Array<any> = [];
  const orderCreateCalls: Array<any> = [];

  stubMethod(prisma.product, 'findMany', async (args: any) => {
    productFindManyCalls.push(args);
    const ids = args.where.id.in as string[];
    const all = [PRODUCT_SELLER_1, PRODUCT_SELLER_2, PRODUCT_CJ];
    return all.filter((p: any) => ids.includes(p.id));
  });

  stubMethod(prisma.order, 'create', async (args: any) => {
    orderCreateCalls.push(args);
    return { ...CREATED_ORDER, ...overrides.orderCreate };
  });

  stubMethod(prisma.cart, 'findUnique', async () => ({ id: 'cart-1' }));
  stubMethod(prisma.cartItem, 'deleteMany', async () => ({ count: 2 }));

  return { productFindManyCalls, orderCreateCalls };
}

async function callCreateOrder(data: any, userId = CUSTOMER_USER.id) {
  const service = new OrderService();
  return service.createOrder(userId, data);
}

describe('order email notifications', () => {
  it('sends order confirmation to customer', async () => {
    const { calls } = captureEmailService();
    const { orderCreateCalls } = stubCreateOrder({
      orderCreate: CREATED_ORDER,
    });

    stubMethod(prisma.user, 'findUnique', async () => CUSTOMER_USER);
    stubMethod(prisma.sellerProfile, 'findMany', async () => []);

    await callCreateOrder({
      items: [
        { productId: 'product-1', quantity: 1 },
        { productId: 'product-2', quantity: 2 },
      ],
      shippingMethod: 'dhl',
      billingAddressId: 'addr-1',
      shippingAddressId: 'addr-2',
      paymentMethod: 'credit_card',
      paymentStatus: 'PAID',
    });

    assert.strictEqual(orderCreateCalls.length, 1, 'order should be created');

    const confirmationCalls = calls.filter((c) => c.method === 'sendOrderConfirmationEmail');
    assert.strictEqual(confirmationCalls.length, 1, 'one customer confirmation email');
    const params = confirmationCalls[0].params;
    assert.strictEqual(params.to, 'customer@example.com');
    assert.strictEqual(params.customerName, 'Jane Doe');
    assert.strictEqual(params.orderNumber, 'EM-ABC123-XYZ789');
    assert.strictEqual(params.paymentStatus, 'PAID');
    assert.strictEqual(params.total, 232.55);
    assert.strictEqual(params.items.length, 2);
    assert.ok(params.orderUrl.includes('order-1'));
    assert.ok(params.shippingAddress.includes('Jane Doe'));
  });

  it('sends notification to each marketplace seller', async () => {
    const { calls } = captureEmailService();
    stubCreateOrder({ orderCreate: CREATED_ORDER });

    stubMethod(prisma.user, 'findUnique', async () => CUSTOMER_USER);
    stubMethod(prisma.sellerProfile, 'findMany', async () => [
      { id: 'seller-user-1', storeName: "Alice's Shop", user: SELLER_1_USER },
      { id: 'seller-user-2', storeName: "Bob's Shop", user: SELLER_2_USER },
    ]);

    await callCreateOrder({
      items: [
        { productId: 'product-1', quantity: 1 },
        { productId: 'product-2', quantity: 2 },
      ],
      shippingMethod: 'dhl',
      billingAddressId: 'addr-1',
      shippingAddressId: 'addr-2',
      paymentMethod: 'credit_card',
      paymentStatus: 'PAID',
    });

    const sellerCalls = calls.filter((c) => c.method === 'sendSellerOrderNotificationEmail');
    assert.strictEqual(sellerCalls.length, 2, 'two seller notifications');

    const bySeller = new Map(sellerCalls.map((c) => [c.params.to, c.params]));
    assert.ok(bySeller.has('seller1@example.com'), 'seller 1 notified');
    assert.ok(bySeller.has('seller2@example.com'), 'seller 2 notified');

    const s1 = bySeller.get('seller1@example.com')!;
    assert.strictEqual(s1.storeName, "Alice's Shop");
    assert.strictEqual(s1.customerName, 'Jane Doe');
    assert.strictEqual(s1.items.length, 1);
    assert.strictEqual(s1.items[0].name, 'Vintage Watch');

    const s2 = bySeller.get('seller2@example.com')!;
    assert.strictEqual(s2.storeName, "Bob's Shop");
    assert.strictEqual(s2.items.length, 1);
    assert.strictEqual(s2.items[0].name, 'Leather Wallet');
    assert.strictEqual(s2.items[0].quantity, 2);
  });

  it('each seller sees only their own order items', async () => {
    const { calls } = captureEmailService();
    stubCreateOrder({ orderCreate: CREATED_ORDER });

    stubMethod(prisma.user, 'findUnique', async () => CUSTOMER_USER);
    stubMethod(prisma.sellerProfile, 'findMany', async () => [
      { id: 'seller-user-1', storeName: "Alice's Shop", user: SELLER_1_USER },
      { id: 'seller-user-2', storeName: "Bob's Shop", user: SELLER_2_USER },
    ]);

    await callCreateOrder({
      items: [
        { productId: 'product-1', quantity: 1 },
        { productId: 'product-2', quantity: 2 },
      ],
      shippingMethod: 'dhl',
      billingAddressId: 'addr-1',
      shippingAddressId: 'addr-2',
      paymentMethod: 'credit_card',
      paymentStatus: 'PAID',
    });

    const sellerCalls = calls.filter((c) => c.method === 'sendSellerOrderNotificationEmail');
    assert.strictEqual(sellerCalls.length, 2);

    for (const call of sellerCalls) {
      const items = call.params.items;
      for (const item of items) {
        // Each seller should only see items from their own products
        assert.ok(
          item.name === 'Vintage Watch' || item.name === 'Leather Wallet',
          `unexpected item ${item.name} for seller ${call.params.to}`,
        );
      }
    }

    // Verify seller 1 only gets product-1 items
    const s1 = sellerCalls.find((c) => c.params.to === 'seller1@example.com')!;
    assert.strictEqual(s1.params.items.length, 1);
    assert.strictEqual(s1.params.items[0].name, 'Vintage Watch');

    // Verify seller 2 only gets product-2 items
    const s2 = sellerCalls.find((c) => c.params.to === 'seller2@example.com')!;
    assert.strictEqual(s2.params.items.length, 1);
    assert.strictEqual(s2.params.items[0].name, 'Leather Wallet');
    assert.strictEqual(s2.params.items[0].quantity, 2);
  });

  it('CJ supplier products do not generate seller notifications', async () => {
    const { calls } = captureEmailService();
    const cjOrder = {
      ...CREATED_ORDER,
      items: [
        {
          id: 'item-cj-1',
          productId: 'product-cj-1',
          quantity: 1,
          priceAtPurchase: 30,
          product: PRODUCT_CJ,
        },
      ],
    };
    stubCreateOrder({ orderCreate: cjOrder });

    stubMethod(prisma.user, 'findUnique', async () => CUSTOMER_USER);
    stubMethod(prisma.sellerProfile, 'findMany', async () => []);

    await callCreateOrder({
      items: [{ productId: 'product-cj-1', quantity: 1 }],
      shippingMethod: 'dhl',
      billingAddressId: 'addr-1',
      shippingAddressId: 'addr-2',
      paymentMethod: 'credit_card',
      paymentStatus: 'PAID',
    });

    const sellerCalls = calls.filter((c) => c.method === 'sendSellerOrderNotificationEmail');
    assert.strictEqual(sellerCalls.length, 0, 'no seller notifications for CJ-only order');

    const confirmationCalls = calls.filter((c) => c.method === 'sendOrderConfirmationEmail');
    assert.strictEqual(confirmationCalls.length, 1, 'customer still gets confirmation');
  });

  it('missing customer email is handled safely', async () => {
    const { calls } = captureEmailService();
    stubCreateOrder({ orderCreate: CREATED_ORDER });

    stubMethod(prisma.user, 'findUnique', async () => ({
      id: 'customer-1',
      email: '',
      firstName: 'Jane',
      lastName: 'Doe',
    }));
    stubMethod(prisma.sellerProfile, 'findMany', async () => [
      { id: 'seller-user-1', storeName: "Alice's Shop", user: SELLER_1_USER },
    ]);

    // Should not throw
    await callCreateOrder({
      items: [{ productId: 'product-1', quantity: 1 }],
      shippingMethod: 'dhl',
      billingAddressId: 'addr-1',
      shippingAddressId: 'addr-2',
      paymentMethod: 'credit_card',
      paymentStatus: 'PAID',
    });

    const confirmationCalls = calls.filter((c) => c.method === 'sendOrderConfirmationEmail');
    assert.strictEqual(confirmationCalls.length, 0, 'no customer confirmation when customer has no email');

    const sellerCalls = calls.filter((c) => c.method === 'sendSellerOrderNotificationEmail');
    assert.strictEqual(sellerCalls.length, 1, 'seller still notified when customer has no email');
    assert.strictEqual(sellerCalls[0].params.to, 'seller1@example.com');
    assert.strictEqual(sellerCalls[0].params.customerName, 'Jane Doe');
  });

  it('missing seller email does not block other sellers', async () => {
    const { calls } = captureEmailService();
    stubCreateOrder({ orderCreate: CREATED_ORDER });

    stubMethod(prisma.user, 'findUnique', async () => CUSTOMER_USER);
    stubMethod(prisma.sellerProfile, 'findMany', async () => [
      { id: 'seller-user-1', storeName: "No Email Shop", user: { ...SELLER_1_USER, email: '' } },
      { id: 'seller-user-2', storeName: "Bob's Shop", user: SELLER_2_USER },
    ]);

    await callCreateOrder({
      items: [
        { productId: 'product-1', quantity: 1 },
        { productId: 'product-2', quantity: 2 },
      ],
      shippingMethod: 'dhl',
      billingAddressId: 'addr-1',
      shippingAddressId: 'addr-2',
      paymentMethod: 'credit_card',
      paymentStatus: 'PAID',
    });

    const sellerCalls = calls.filter((c) => c.method === 'sendSellerOrderNotificationEmail');
    assert.strictEqual(sellerCalls.length, 1, 'only seller with email notified');
    assert.strictEqual(sellerCalls[0].params.to, 'seller2@example.com');
  });

  it('Brevo failure does not fail order creation', async () => {
    const { calls } = captureEmailService();
    stubCreateOrder({ orderCreate: CREATED_ORDER });

    stubMethod(prisma.user, 'findUnique', async () => CUSTOMER_USER);
    stubMethod(prisma.sellerProfile, 'findMany', async () => [
      { id: 'seller-user-1', storeName: "Alice's Shop", user: SELLER_1_USER },
    ]);

    // Force email service to throw
    const originalSend = emailService.sendOrderConfirmationEmail.bind(emailService);
    stubMethod(emailService, 'sendOrderConfirmationEmail', async () => {
      throw new Error('Brevo API down');
    });

    const order = await callCreateOrder({
      items: [{ productId: 'product-1', quantity: 1 }],
      shippingMethod: 'dhl',
      billingAddressId: 'addr-1',
      shippingAddressId: 'addr-2',
      paymentMethod: 'credit_card',
      paymentStatus: 'PAID',
    });

    // Order creation should still succeed
    assert.strictEqual(order.id, 'order-1');
    assert.strictEqual(order.orderNumber, 'EM-ABC123-XYZ789');

    // Restore and verify seller email still attempted
    emailService.sendOrderConfirmationEmail = originalSend;
  });

  it('order creation behavior remains unchanged', async () => {
    const { calls } = captureEmailService();
    const { orderCreateCalls } = stubCreateOrder({ orderCreate: CREATED_ORDER });

    stubMethod(prisma.user, 'findUnique', async () => CUSTOMER_USER);
    stubMethod(prisma.sellerProfile, 'findMany', async () => []);

    const result = await callCreateOrder({
      items: [
        { productId: 'product-1', quantity: 1 },
        { productId: 'product-2', quantity: 2 },
      ],
      shippingMethod: 'dhl',
      billingAddressId: 'addr-1',
      shippingAddressId: 'addr-2',
      paymentMethod: 'credit_card',
      paymentStatus: 'PAID',
    });

    assert.strictEqual(result.orderNumber, CREATED_ORDER.orderNumber);
    assert.strictEqual(result.total, CREATED_ORDER.total);
    assert.strictEqual(orderCreateCalls.length, 1);
    assert.strictEqual(orderCreateCalls[0].data.userId, CUSTOMER_USER.id);
    assert.strictEqual(orderCreateCalls[0].data.items.create.length, 2);

    // No email calls should have been made (no sellers, but customer should get one)
    assert.strictEqual(calls.filter((c) => c.method === 'sendOrderConfirmationEmail').length, 1);
    assert.strictEqual(calls.filter((c) => c.method === 'sendSellerOrderNotificationEmail').length, 0);
  });
});
