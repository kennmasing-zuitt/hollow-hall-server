import { createExample } from './createExample.js';
import { deleteExample } from './deleteExample.js';
import { findById } from './findById.js';
import { listExamples } from './listExamples.js';
import { updateExample } from './updateExample.js';

export const exampleRepository = {
    createExample,
    listExamples,
    findById,
    updateExample,
    deleteExample,
};
