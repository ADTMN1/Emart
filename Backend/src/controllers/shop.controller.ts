import { Request, Response, NextFunction } from 'express';
import shopService from '../services/shop.service';
import { sendSuccess } from '../utils/response';

export class ShopController {
  async getShop(req: Request, res: Response, next: NextFunction) {
    try {
      const page = req.query.page ? Number(req.query.page) : 1;
      const limit = req.query.limit ? Number(req.query.limit) : 24;
      const result = await shopService.getShop(req.params.sellerId, page, limit);
      return sendSuccess(res, result, 'Shop retrieved successfully');
    } catch (error) {
      next(error);
    }
  }
}

export default new ShopController();
