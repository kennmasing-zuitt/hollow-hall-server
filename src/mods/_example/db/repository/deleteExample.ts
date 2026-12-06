import { ExampleModel } from '../example.model.js';

// true when a document was deleted
export const deleteExample = async (id: string): Promise<boolean> => {
    const result = await ExampleModel.deleteOne({ _id: id });
    return result.deletedCount > 0;
};
