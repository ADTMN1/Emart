import prisma from '../config/database';
import { BadRequestError, NotFoundError, ValidationError } from '../utils/errors';
import walletService from './wallet.service';

export type BalanceAction = 'ADD' | 'DEDUCT';

const roundCurrency = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export class AdminWalletService {
  constructor(
    private readonly db = prisma,
    private readonly wallets = walletService,
  ) {}

  async listSellerWallets() {
    const profiles = await this.db.sellerProfile.findMany({
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            role: true,
            wallet: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const sellers = await Promise.all(
      profiles.map(async (profile) => {
        const hadWallet = Boolean(profile.user?.wallet);
        const wallet = await this.wallets.getWallet(profile.userId);
        return this.formatSellerWallet(profile, profile.user, wallet, hadWallet);
      }),
    );

    return { sellers, total: sellers.length };
  }

  async getSellerWallet(sellerId: string) {
    const profile = await this.db.sellerProfile.findUnique({
      where: { id: sellerId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            role: true,
            wallet: true,
          },
        },
      },
    });
    if (!profile) {
      throw new NotFoundError('Seller profile not found.');
    }

    const hadWallet = Boolean(profile.user?.wallet);
    const wallet = await this.wallets.getWallet(profile.userId);
    return this.formatSellerWallet(profile, profile.user, wallet, hadWallet);
  }

  async adjustSellerBalance(
    sellerId: string,
    amount: number,
    action: BalanceAction,
    reason: string,
    adminId: string,
  ) {
    const profile = await this.db.sellerProfile.findUnique({ where: { id: sellerId } });
    if (!profile) {
      throw new NotFoundError('Seller profile not found.');
    }

    const numericAmount = typeof amount === 'number' ? amount : Number(amount);
    const normalizedAmount = roundCurrency(numericAmount);
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      throw new BadRequestError('Adjustment amount must be greater than zero.');
    }
    if (action !== 'ADD' && action !== 'DEDUCT') {
      throw new ValidationError('Adjustment action must be ADD or DEDUCT.');
    }

    const normalizedReason = String(reason ?? '').replace(/\s+/g, ' ').trim();
    if (normalizedReason.length < 3 || normalizedReason.length > 500) {
      throw new ValidationError('Reason must be between 3 and 500 characters.');
    }

    await this.wallets.getWallet(profile.userId);

    const result = await this.db.$transaction(async (tx: any) => {
      const wallet = await tx.wallet.findUnique({ where: { userId: profile.userId } });
      if (!wallet) {
        throw new NotFoundError('Seller wallet not found.');
      }
      if (!wallet.isActive) {
        throw new BadRequestError('Seller wallet is not active.');
      }

      const balanceBefore = roundCurrency(wallet.balance);
      const balanceAfter = roundCurrency(
        action === 'ADD' ? balanceBefore + normalizedAmount : balanceBefore - normalizedAmount,
      );
      if (balanceAfter < 0) {
        throw new BadRequestError(
          `Insufficient balance. Available: $${balanceBefore.toFixed(2)}`,
        );
      }

      const updatedWallet = await tx.wallet.update({
        where: { id: wallet.id },
        data: { balance: balanceAfter },
      });
      const transaction = await tx.walletTransaction.create({
        data: {
          userId: profile.userId,
          walletId: wallet.id,
          type: 'ADJUSTMENT',
          amount: normalizedAmount,
          balanceBefore,
          balanceAfter,
          status: 'COMPLETED',
          description: `Admin balance ${action === 'ADD' ? 'credit' : 'debit'}`,
          reference: profile.id,
          paymentMethod: 'Admin Adjustment',
          notes: `${normalizedReason} (by admin ${adminId})`,
          processedAt: new Date(),
        },
      });

      return { transaction, wallet: updatedWallet };
    });

    return {
      sellerId: profile.id,
      storeName: profile.storeName,
      action,
      ...result,
    };
  }

  private formatSellerWallet(profile: any, user: any, wallet: any, hadWallet: boolean) {
    return {
      sellerId: profile.id,
      storeName: profile.storeName,
      status: profile.status,
      userId: profile.userId,
      user: {
        id: user?.id ?? profile.userId,
        email: user?.email ?? '',
        firstName: user?.firstName ?? null,
        lastName: user?.lastName ?? null,
        role: user?.role ?? 'SELLER',
      },
      hasWallet: hadWallet,
      wallet: {
        id: wallet.id,
        balance: wallet.balance,
        currency: wallet.currency,
        isActive: wallet.isActive,
      },
    };
  }
}

export default new AdminWalletService();
