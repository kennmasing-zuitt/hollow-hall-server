import type { Request, Response } from 'express';
import { Paginated, Pagination } from '../../../../../shared/pagination.js';
import { exampleService } from '../../../service/index.js';
import { ExampleDto, toExampleDto } from '../dto/example.dto.js';

export const listExamples = async (
    req: Request,
    res: Response<Paginated<ExampleDto>>,
): Promise<void> => {
    const page = await exampleService.listExamples(req.validatedQuery as Pagination);
    res.json({ ...page, data: page.data.map(toExampleDto) });
};
