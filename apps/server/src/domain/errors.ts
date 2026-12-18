export class BadRequestError extends Error {
  readonly statusCode = 400;
  readonly code = 'bad_request';
  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

export class NotFoundError extends Error {
  readonly statusCode = 404;
  readonly code = 'not_found';
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error {
  readonly statusCode = 409;
  readonly code = 'conflict';
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class ReplyGenerationError extends Error {
  readonly statusCode = 503;
  constructor(
    message: string,
    public readonly code: string,
    public readonly persistedUserMessageId: string,
    public readonly retryable = true,
  ) {
    super(message);
    this.name = 'ReplyGenerationError';
  }
}
