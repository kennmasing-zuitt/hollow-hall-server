import type { ClientSession, PipelineStage } from 'mongoose';
import { EventModel } from '../event.model.js';
import type { EventRecord } from '../event.types.js';

export type AdminGroup = 'on_sale' | 'draft' | 'past' | 'cancelled';
const GROUP_ORDER: Record<AdminGroup, number> = { on_sale: 0, draft: 1, past: 2, cancelled: 3 };

export interface ListAdminFilter {
    now: Date;
    // Plain text; escaped here, never used as a pattern
    q?: string;
    status?: AdminGroup;
    page: number;
    pageSize: number;
}

export interface AdminPage {
    items: EventRecord[];
    counts: Record<AdminGroup | 'all', number>;
    total: number;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One aggregation: the group of each event (past = on sale and started), counts that follow the
// search text only, and one page of the chosen group. Order: on sale, draft, past, cancelled;
// then the earlier show first, events with no date last.
export const listAdmin = async (
    { now, q, status, page, pageSize }: ListAdminFilter,
    session?: ClientSession,
): Promise<AdminPage> => {
    const pattern = q ? new RegExp(escapeRegExp(q), 'i') : null;
    const match: PipelineStage[] = pattern
        ? [
              {
                  $match: {
                      $or: [
                          { title: pattern },
                          { headliner: pattern },
                          { acts: pattern },
                          { 'venue.label': pattern },
                          { 'venue.city': pattern },
                      ],
                  },
              },
          ]
        : [];
    const inGroup: PipelineStage.FacetPipelineStage[] = status
        ? [{ $match: { _group: status } }]
        : [];
    const pipeline: PipelineStage[] = [
        ...match,
        {
            $addFields: {
                _group: {
                    $cond: [
                        {
                            $and: [
                                { $eq: ['$status', 'on_sale'] },
                                { $eq: [{ $type: '$startsAt' }, 'date'] },
                                { $lt: ['$startsAt', now] },
                            ],
                        },
                        'past',
                        '$status',
                    ],
                },
            },
        },
        {
            $facet: {
                counts: [{ $group: { _id: '$_group', n: { $sum: 1 } } }],
                total: [...inGroup, { $count: 'n' }],
                items: [
                    ...inGroup,
                    {
                        $addFields: {
                            _order: {
                                $switch: {
                                    branches: (Object.keys(GROUP_ORDER) as AdminGroup[]).map(
                                        (group) => ({
                                            case: { $eq: ['$_group', group] },
                                            then: GROUP_ORDER[group],
                                        }),
                                    ),
                                    default: 4,
                                },
                            },
                            _noDate: {
                                $cond: [{ $eq: [{ $type: '$startsAt' }, 'date'] }, 0, 1],
                            },
                        },
                    },
                    { $sort: { _order: 1, _noDate: 1, startsAt: 1, _id: 1 } },
                    { $skip: (page - 1) * pageSize },
                    { $limit: pageSize },
                    { $project: { _group: 0, _order: 0, _noDate: 0 } },
                ],
            },
        },
    ];
    const [out] = await EventModel.aggregate<{
        counts: { _id: AdminGroup; n: number }[];
        total: { n: number }[];
        items: EventRecord[];
    }>(pipeline, { session });
    const counts = { all: 0, on_sale: 0, draft: 0, past: 0, cancelled: 0 };
    for (const { _id, n } of out?.counts ?? []) {
        if (_id in counts) counts[_id] = n;
        counts.all += n;
    }
    return { items: out?.items ?? [], counts, total: out?.total[0]?.n ?? 0 };
};
