import type {
  FilterQuery,
  Model,
  SortOrder,
  ProjectionType,
  QueryOptions,
} from 'mongoose';

export type PageRequest = {
  page?: number;
  limit?: number;
  filter?: FilterQuery<unknown>;
  sort?: Record<string, SortOrder>;
  projection?: ProjectionType<unknown>;
  queryOptions?: QueryOptions<unknown>;
};

export type PaginatedResponse<T> = {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
};

export async function paginate<T>(
  model: Model<T>,
  request: PageRequest,
): Promise<PaginatedResponse<T>> {
  const page = Math.max(Number(request.page ?? 1), 1);
  const limit = Math.min(Math.max(Number(request.limit ?? 20), 1), 200);
  const filter = request.filter ?? {};
  const sort = request.sort ?? {};

  const [total, rows] = await Promise.all([
    model.countDocuments(filter as FilterQuery<T>).exec(),
    model
      .find(filter as FilterQuery<T>, request.projection as ProjectionType<T> | null, {
        ...request.queryOptions,
        skip: (page - 1) * limit,
        limit,
        sort,
      })
      .lean()
      .exec(),
  ]);

  return {
    data: rows as T[],
    meta: {
      page,
      limit,
      total,
      totalPages: Math.max(Math.ceil(total / limit), 1),
      hasNext: page * limit < total,
      hasPrev: page > 1,
    },
  };
}

