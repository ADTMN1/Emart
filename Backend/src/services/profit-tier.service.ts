import prisma from '../config/database';
import { BadRequestError, ConflictError, NotFoundError, ValidationError } from '../utils/errors';

const roundCurrency = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export interface ProfitTierInput {
  minAmount: number;
  maxAmount?: number | null;
  rate: number;
  isActive?: boolean;
}

export interface ProfitTierRow {
  id: string;
  minAmount: number;
  maxAmount: number | null;
  rate: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export class ProfitTierService {
  constructor(private readonly db = prisma) {}

  async listProfitTiers() {
    const tiers = await this.db.profitTier.findMany({
      orderBy: [{ isActive: 'desc' }, { minAmount: 'asc' }],
    });
    return { tiers, total: tiers.length };
  }

  async getProfitTier(id: string) {
    const tier = await this.db.profitTier.findUnique({ where: { id } });
    if (!tier) {
      throw new NotFoundError('Profit tier not found.');
    }
    return tier;
  }

  async createProfitTier(data: ProfitTierInput) {
    const numericMin = typeof data.minAmount === 'number' ? data.minAmount : Number(data.minAmount);
    const numericMax = data.maxAmount === undefined || data.maxAmount === null ? null : Number(data.maxAmount);
    const numericRate = typeof data.rate === 'number' ? data.rate : Number(data.rate);

    if (!Number.isFinite(numericMin) || numericMin < 0) {
      throw new BadRequestError('minAmount must be a non-negative number.');
    }
    if (numericMax !== null && (!Number.isFinite(numericMax) || numericMax <= numericMin)) {
      throw new BadRequestError('maxAmount must be greater than minAmount.');
    }
    if (!Number.isFinite(numericRate) || numericRate < 0 || numericRate > 1) {
      throw new BadRequestError('rate must be between 0 and 1 (e.g. 0.15 for 15%).');
    }

    // Prevent overlapping active ranges: the new tier's min must not fall
    // inside an existing active tier, and no existing active tier's min may
    // fall inside the new tier's [min, max) range.
    const existing = await this.db.profitTier.findMany({ where: { isActive: true } });
    for (const tier of existing) {
      const tMin = Number(tier.minAmount);
      const tMax = tier.maxAmount === null ? Infinity : Number(tier.maxAmount);
      if (numericMin >= tMin && numericMin < tMax) {
        throw new ConflictError(`minAmount ${numericMin} overlaps an active tier starting at ${tMin}.`);
      }
      if (numericMax !== null && tMin >= numericMin && tMin < numericMax) {
        throw new ConflictError(`Active tier minAmount ${tMin} overlaps the new range [${numericMin}, ${numericMax}).`);
      }
    }

    const tier = await this.db.profitTier.create({
      data: {
        minAmount: numericMin,
        maxAmount: numericMax,
        rate: numericRate,
        isActive: data.isActive !== false,
      },
    });
    return tier;
  }

  async updateProfitTier(id: string, data: Partial<ProfitTierInput>) {
    const existing = await this.db.profitTier.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Profit tier not found.');
    }

    const numericMin = data.minAmount === undefined ? Number(existing.minAmount) : Number(data.minAmount);
    const numericMax = data.maxAmount === undefined ? (existing.maxAmount === null ? null : Number(existing.maxAmount)) : (data.maxAmount === null ? null : Number(data.maxAmount));
    const numericRate = data.rate === undefined ? Number(existing.rate) : Number(data.rate);

    if (!Number.isFinite(numericMin) || numericMin < 0) {
      throw new BadRequestError('minAmount must be a non-negative number.');
    }
    if (numericMax !== null && (!Number.isFinite(numericMax) || numericMax <= numericMin)) {
      throw new BadRequestError('maxAmount must be greater than minAmount.');
    }
    if (!Number.isFinite(numericRate) || numericRate < 0 || numericRate > 1) {
      throw new BadRequestError('rate must be between 0 and 1 (e.g. 0.15 for 15%).');
    }

    // Overlap check against other active tiers (exclude self).
    const others = await this.db.profitTier.findMany({
      where: { isActive: true, id: { not: id } },
    });
    for (const tier of others) {
      const tMin = Number(tier.minAmount);
      const tMax = tier.maxAmount === null ? Infinity : Number(tier.maxAmount);
      if (numericMin >= tMin && numericMin < tMax) {
        throw new ConflictError(`minAmount ${numericMin} overlaps an active tier starting at ${tMin}.`);
      }
      if (numericMax !== null && tMin >= numericMin && tMin < numericMax) {
        throw new ConflictError(`Active tier minAmount ${tMin} overlaps the updated range [${numericMin}, ${numericMax}).`);
      }
    }

    const tier = await this.db.profitTier.update({
      where: { id },
      data: {
        ...(data.minAmount !== undefined && { minAmount: numericMin }),
        ...(data.maxAmount !== undefined && { maxAmount: numericMax }),
        ...(data.rate !== undefined && { rate: numericRate }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
      },
    });
    return tier;
  }

  async deleteProfitTier(id: string) {
    const existing = await this.db.profitTier.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Profit tier not found.');
    }
    await this.db.profitTier.delete({ where: { id } });
    return { id };
  }

  /**
   * Resolve the active profit tiers ordered by minAmount ascending, used by
   * OrderService.calculateProfit. Falls back to the built-in defaults when the
   * table is empty or unavailable so order creation never breaks.
   */
  async resolveActiveTiers(): Promise<Array<{ minAmount: number; maxAmount: number | null; rate: number }>> {
    try {
      const tiers = await this.db.profitTier.findMany({
        where: { isActive: true },
        orderBy: { minAmount: 'asc' },
        select: { minAmount: true, maxAmount: true, rate: true },
      });
      if (tiers.length > 0) {
        return tiers.map((t) => ({
          minAmount: Number(t.minAmount),
          maxAmount: t.maxAmount === null ? null : Number(t.maxAmount),
          rate: Number(t.rate),
        }));
      }
    } catch {
      // Table may not exist yet (fresh DB before migration) — fall back below.
    }

    // Built-in defaults matching the original hardcoded rates.
    return [
      { minAmount: 0, maxAmount: 5000, rate: 0.15 },
      { minAmount: 5000, maxAmount: 10000, rate: 0.20 },
      { minAmount: 10000, maxAmount: 20000, rate: 0.25 },
      { minAmount: 20000, maxAmount: null, rate: 0.30 },
    ];
  }
}

export default new ProfitTierService();
