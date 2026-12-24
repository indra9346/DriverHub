/** An error whose message is safe to show to the caller. */
export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** A business rule said no (the same as RAISE EXCEPTION in the old database). */
export const raise = (message, code = 'P0001') => { throw new ApiError(400, code, message); };

export const denied = (ctx, message) => new ApiError(ctx.uid ? 403 : 401, '42501', message);

/** Database errors in the shape the website already understands. */
export function fromDbError(error) {
  switch (error?.code) {
    case 'ER_DUP_ENTRY': return new ApiError(409, '23505', 'duplicate key value violates unique constraint');
    case 'ER_NO_REFERENCED_ROW':
    case 'ER_NO_REFERENCED_ROW_2':
    case 'ER_ROW_IS_REFERENCED':
    case 'ER_ROW_IS_REFERENCED_2': return new ApiError(409, '23503', 'A related record does not exist');
    case 'ER_DATA_TOO_LONG': return new ApiError(400, '22001', 'A value is too long');
    default: return null;
  }
}
