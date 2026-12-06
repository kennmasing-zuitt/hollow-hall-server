import { NotFoundError } from '../../../shared/errors/AppError.js';
import { Example, UpdateExampleData } from '../db/example.types.js';
import { exampleRepository } from '../db/repository/index.js';

export const updateExample = async (id: string, data: UpdateExampleData): Promise<Example> => {
    const updated = await exampleRepository.updateExample(id, data);
    if (!updated) throw new NotFoundError('Example not found.');
    return updated;
};
