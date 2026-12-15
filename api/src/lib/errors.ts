/** An error whose message is safe and useful to show to the user. */
export class UserError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new UserError(404, `${what} not found.`, 'not_found');
