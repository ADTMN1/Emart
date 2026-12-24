import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';
import adminWalletService from '../services/admin-wallet.service';
import { sendSuccess } from '../utils/response';

class AdminWalletController {
  async listSellerWallets(_req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await adminWalletService.listSellerWallets();
      sendSuccess(res, data, 'Seller accounts retrieved successfully');
    } catch (error) {
      next(error);
    }
  }

  async getSellerWallet(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await adminWalletService.getSellerWallet(req.params.sellerId);
      sendSuccess(res, data, 'Seller account retrieved successfully');
    } catch (error) {
      next(error);
    }
  }

  async adjustSellerBalance(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { action, amount, reason } = req.body;
      const data = await adminWalletService.adjustSellerBalance(
        req.params.sellerId,
        amount,
        action,
        reason,
        req.user!.id,
      );
      sendSuccess(res, data, 'Seller balance adjusted successfully');
    } catch (error) {
      next(error);
    }
  }
}

export default new AdminWalletController();
