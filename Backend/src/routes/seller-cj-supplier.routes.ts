import { Router } from 'express';
import cjSupplierController from '../controllers/cj-supplier.controller';
import { validate } from '../middleware/validator';
import { authenticate } from '../middleware/auth';
import {
  searchCJProductsValidation,
  getCJProductDetailValidation,
  importCJProductValidation,
  importCJCategoryValidation,
} from '../middleware/validations/cj-supplier.validation';

const router = Router();

// Seller CJ supplier routes require authentication; controller enforces approved seller ownership.
router.use(authenticate);

router.get('/categories', cjSupplierController.getCategories.bind(cjSupplierController));

router.post(
  '/categories/:categoryId/import',
  importCJCategoryValidation,
  validate,
  cjSupplierController.importCategoryForSeller.bind(cjSupplierController)
);

router.get(
  '/products',
  searchCJProductsValidation,
  validate,
  cjSupplierController.searchProducts.bind(cjSupplierController)
);

router.get(
  '/products/:productId',
  getCJProductDetailValidation,
  validate,
  cjSupplierController.getProductDetail.bind(cjSupplierController)
);

router.post(
  '/products/:productId/import',
  importCJProductValidation,
  validate,
  cjSupplierController.importProductForSeller.bind(cjSupplierController)
);

router.get('/imports/:runId', cjSupplierController.getSellerImportRun.bind(cjSupplierController));

export default router;
