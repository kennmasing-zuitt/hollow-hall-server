import { CreateExampleData, Example } from '../example.types.js';
import { ExampleModel } from '../example.model.js';

export const createExample = async (data: CreateExampleData): Promise<Example> => {
    const doc = await ExampleModel.create(data);
    return doc.toObject();
};
