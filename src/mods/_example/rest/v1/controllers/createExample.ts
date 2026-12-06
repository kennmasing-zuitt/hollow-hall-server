import type { Response } from 'express';
import { BodyRequest } from '../../../../../shared/types/http.types.js';
import { exampleService } from '../../../service/index.js';
import { ExampleDto, ExampleInput, toExampleDto } from '../dto/example.dto.js';

export const createExample = async (
    req: BodyRequest<ExampleInput>,
    res: Response<{ doc: ExampleDto }>,
): Promise<void> => {
    const { firstName, lastName } = req.validatedData as ExampleInput;
    const example = await exampleService.createExample({ firstName, lastName });
    res.status(201).json({ doc: toExampleDto(example) });
};
