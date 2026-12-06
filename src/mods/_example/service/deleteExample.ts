import { NotFoundError } from '../../../shared/errors/AppError.js';
import { exampleRepository } from '../db/repository/index.js';

export const deleteExample = async (id: string): Promise<void> => {
    const deleted = await exampleRepository.deleteExample(id);
    if (!deleted) throw new NotFoundError('Example not found.');
};
