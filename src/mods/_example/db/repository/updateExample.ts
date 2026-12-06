import { Example, UpdateExampleData } from '../example.types.js';
import { ExampleModel } from '../example.model.js';

// Only the two known fields reach the update; nothing from the client is passed as an operator.
export const updateExample = async (
    id: string,
    { firstName, lastName }: UpdateExampleData,
): Promise<Example | null> => {
    const changes: UpdateExampleData = {};
    if (firstName !== undefined) changes.firstName = firstName;
    if (lastName !== undefined) changes.lastName = lastName;
    return ExampleModel.findOneAndUpdate(
        { _id: id },
        { $set: changes },
        { returnDocument: 'after' },
    ).lean<Example>();
};
