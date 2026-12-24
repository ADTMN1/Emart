import { Router } from 'express';
import shopController from '../controllers/shop.controller';
import { shopParamValidation } from '../middleware/validations/shop.validation';
import { setPublicCache } from '../middleware/cache';

const router = Router();

router.get('/:sellerId', shopParamValidation, setPublicCache, shopController.getShop);

export default router;
