import { NotFoundError } from '../../../shared/errors/AppError.js';
import { Example } from '../db/example.types.js';
import { exampleRepository } from '../db/repository/index.js';

export const readExample = async (id: string): Promise<Example> => {
    const example = await exampleRepository.findById(id);
    if (!example) throw new NotFoundError('Example not found.');
    return example;
};
