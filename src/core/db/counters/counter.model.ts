import { model, Schema } from 'mongoose';

// ERD v7 `counters`: one document per prefix and Manila day (`_id` "HHB-261206"), `seq` is the
// last number handed out. Only allocateRef writes to it.
export const CounterSchema = new Schema(
    {
        _id: { type: String, required: true },
        seq: { type: Number, required: true, default: 0, min: 0 },
    },
    { collection: 'counters', versionKey: false },
);

export const CounterModel = model('Counter', CounterSchema);
