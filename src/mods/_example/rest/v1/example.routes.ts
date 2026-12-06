import { Router } from 'express';
import { validate } from '../../../../core/middleware/validate.js';
import { PaginationSchema } from '../../../../shared/pagination.js';
import { EXAMPLE_PATHS } from '../routes/paths.js';
import { exampleController } from './controllers/index.js';
import { ExampleIdParams, ExampleInput, ExampleUpdateInput } from './dto/example.dto.js';

export const exampleRouter = Router();

exampleRouter.post(
    EXAMPLE_PATHS.collection,
    validate(ExampleInput),
    exampleController.createExample,
);
exampleRouter.get(
    EXAMPLE_PATHS.collection,
    validate(PaginationSchema, 'query'),
    exampleController.listExamples,
);
exampleRouter.get(
    EXAMPLE_PATHS.byId,
    validate(ExampleIdParams, 'params'),
    exampleController.readExample,
);
exampleRouter.patch(
    EXAMPLE_PATHS.byId,
    validate(ExampleIdParams, 'params'),
    validate(ExampleUpdateInput),
    exampleController.updateExample,
);
exampleRouter.delete(
    EXAMPLE_PATHS.byId,
    validate(ExampleIdParams, 'params'),
    exampleController.deleteExample,
);
