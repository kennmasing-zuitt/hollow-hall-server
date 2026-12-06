import { CreateExampleData, Example } from '../db/example.types.js';
import { exampleRepository } from '../db/repository/index.js';

export const createExample = async (data: CreateExampleData): Promise<Example> => {
    return exampleRepository.createExample({
        firstName: data.firstName,
        lastName: data.lastName,
    });
};
