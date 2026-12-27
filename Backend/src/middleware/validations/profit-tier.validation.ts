import { body, param } from 'express-validator';
import { validate } from '../validator';

const tierIdParam = param('id')
  .isUUID()
  .withMessage('Invalid profit tier ID.');

export const profitTierIdValidation = [tierIdParam, validate];

export const createProfitTierValidation = [
  body('minAmount')
    .exists({ checkFalsy: true })
    .withMessage('minAmount is required.')
    .bail()
    .isFloat({ min: 0 })
    .withMessage('minAmount must be a non-negative number.'),
  body('maxAmount')
    .optional({ checkFalsy: true, nullable: true })
    .isFloat({ gt: 0 })
    .withMessage('maxAmount must be greater than zero.'),
  body('rate')
    .exists({ checkFalsy: true })
    .withMessage('rate is required.')
    .bail()
    .isFloat({ min: 0, max: 1 })
    .withMessage('rate must be between 0 and 1 (e.g. 0.15 for 15%).'),
  body('isActive')
    .optional({ checkFalsy: true })
    .isBoolean()
    .withMessage('isActive must be a boolean.'),
  validate,
];

export const updateProfitTierValidation = [
  tierIdParam,
  body('minAmount')
    .optional({ checkFalsy: true })
    .isFloat({ min: 0 })
    .withMessage('minAmount must be a non-negative number.'),
  body('maxAmount')
    .optional({ checkFalsy: true, nullable: true })
    .isFloat({ gt: 0 })
    .withMessage('maxAmount must be greater than zero.'),
  body('rate')
    .optional({ checkFalsy: true })
    .isFloat({ min: 0, max: 1 })
    .withMessage('rate must be between 0 and 1 (e.g. 0.15 for 15%).'),
  body('isActive')
    .optional({ checkFalsy: true })
    .isBoolean()
    .withMessage('isActive must be a boolean.'),
  validate,
];
