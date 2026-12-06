import type { Request, Response } from 'express';
import { exampleService } from '../../../service/index.js';
import {
    ExampleDto,
    ExampleIdParams,
    ExampleUpdateInput,
    toExampleDto,
} from '../dto/example.dto.js';

export const updateExample = async (
    req: Request,
    res: Response<{ doc: ExampleDto }>,
): Promise<void> => {
    const { id } = req.validatedParams as ExampleIdParams;
    const example = await exampleService.updateExample(id, req.validatedData as ExampleUpdateInput);
    res.json({ doc: toExampleDto(example) });
};
