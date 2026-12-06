import type { Request, Response } from 'express';
import { exampleService } from '../../../service/index.js';
import { ExampleDto, ExampleIdParams, toExampleDto } from '../dto/example.dto.js';

export const readExample = async (
    req: Request,
    res: Response<{ doc: ExampleDto }>,
): Promise<void> => {
    const { id } = req.validatedParams as ExampleIdParams;
    const example = await exampleService.readExample(id);
    res.json({ doc: toExampleDto(example) });
};
