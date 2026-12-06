import type { Request, Response } from 'express';
import { exampleService } from '../../../service/index.js';
import { ExampleIdParams } from '../dto/example.dto.js';

export const deleteExample = async (req: Request, res: Response): Promise<void> => {
    const { id } = req.validatedParams as ExampleIdParams;
    await exampleService.deleteExample(id);
    res.status(204).end();
};
