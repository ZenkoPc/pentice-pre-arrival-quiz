import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Res,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser, Roles } from '../auth/roles.js';
import {
  createAttemptSchema,
  submitSchema,
  type CreateAttemptInput,
  type SubmitInput,
} from './attempts.schemas.js';
import { AttemptsService, type AttemptView } from './attempts.service.js';

const validate = [StandardSchemaValidationPipe];

/** Guests only. guestRef comes from the token, never from the body. */
@Roles('guest')
@Controller('v1/attempts')
export class AttemptsController {
  constructor(private readonly attempts: AttemptsService) {}

  /** 201 with a new attempt, or 200 with the pending one (same token, same quiz). */
  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createAttemptSchema, pipes: validate })
    body: CreateAttemptInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AttemptView> {
    const { created, attempt } = await this.attempts.create(
      user,
      body.buildingId,
    );
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return attempt;
  }

  @Get(':token')
  get(
    @CurrentUser() user: AuthUser,
    @Param('token') token: string,
  ): Promise<AttemptView> {
    return this.attempts.get(user, token);
  }

  /** Creates the attempt's one submission: 201 with the result, 409 the second time. */
  @Post(':token/submission')
  submit(
    @CurrentUser() user: AuthUser,
    @Param('token') token: string,
    @Body({ schema: submitSchema, pipes: validate }) body: SubmitInput,
  ): Promise<AttemptView> {
    return this.attempts.submit(user, token, body);
  }

  /** Creates a retake of a failed attempt: 201 with the new attempt. */
  @Post(':token/retakes')
  retake(
    @CurrentUser() user: AuthUser,
    @Param('token') token: string,
  ): Promise<AttemptView> {
    return this.attempts.retake(user, token);
  }
}
