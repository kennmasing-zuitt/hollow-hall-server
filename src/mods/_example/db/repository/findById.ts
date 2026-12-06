import { Example } from '../example.types.js';
import { ExampleModel } from '../example.model.js';

export const findById = async (id: string): Promise<Example | null> => {
    return ExampleModel.findById(id).lean<Example>();
};
