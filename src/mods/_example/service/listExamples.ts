import { Paginated, Pagination } from '../../../shared/pagination.js';
import { Example } from '../db/example.types.js';
import { exampleRepository } from '../db/repository/index.js';

export const listExamples = async (pagination: Pagination): Promise<Paginated<Example>> => {
    return exampleRepository.listExamples(pagination);
};
