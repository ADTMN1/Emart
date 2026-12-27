import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';
import profitTierService from '../services/profit-tier.service';
import { sendSuccess } from '../utils/response';

class ProfitTierController {
  async listProfitTiers(_req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await profitTierService.listProfitTiers();
      sendSuccess(res, data, 'Profit tiers retrieved successfully');
    } catch (error) {
      next(error);
    }
  }

  async getProfitTier(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await profitTierService.getProfitTier(req.params.id);
      sendSuccess(res, data, 'Profit tier retrieved successfully');
    } catch (error) {
      next(error);
    }
  }

  async createProfitTier(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await profitTierService.createProfitTier(req.body);
      sendSuccess(res, data, 'Profit tier created successfully', 201);
    } catch (error) {
      next(error);
    }
  }

  async updateProfitTier(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await profitTierService.updateProfitTier(req.params.id, req.body);
      sendSuccess(res, data, 'Profit tier updated successfully');
    } catch (error) {
      next(error);
    }
  }

  async deleteProfitTier(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const data = await profitTierService.deleteProfitTier(req.params.id);
      sendSuccess(res, data, 'Profit tier deleted successfully');
    } catch (error) {
      next(error);
    }
  }
}

export default new ProfitTierController();
