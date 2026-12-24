import prisma from '../config/database';
import { NotFoundError } from '../utils/errors';
import { storefrontProductSelect } from './product.service';

export class ShopService {
  constructor(private readonly db: typeof prisma = prisma) {}

  async getShop(sellerId: string, page = 1, limit = 24) {
    const shop = await this.db.sellerProfile.findUnique({
      where: { id: sellerId },
      select: {
        id: true,
        storeName: true,
        storeDescription: true,
        logoUrl: true,
        bannerUrl: true,
        status: true,
        createdAt: true,
      },
    });

    if (!shop || shop.status !== 'APPROVED') {
      throw new NotFoundError('Shop not found');
    }

    const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
    const safeLimit = Number.isFinite(limit) && limit >= 1 ? Math.min(Math.floor(limit), 50) : 24;
    const skip = (safePage - 1) * safeLimit;

    const where = { sellerId, isAvailable: true };

    const [products, total] = await Promise.all([
      this.db.product.findMany({
        where,
        select: storefrontProductSelect,
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
      }),
      this.db.product.count({ where }),
    ]);

    return {
      shop,
      products,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }
}

export default new ShopService();
