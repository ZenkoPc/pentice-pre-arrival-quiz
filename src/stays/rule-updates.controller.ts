import {
  Controller,
  Get,
  Query,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser, Roles } from '../auth/roles.js';
import {
  ruleUpdatesQuerySchema,
  type RuleUpdatesQuery,
} from './stays.schemas.js';
import { StaysService, type RuleUpdatesView } from './stays.service.js';

/** Guests only. guestRef comes from the token. */
@Roles('guest')
@Controller('v1/rule-updates')
export class RuleUpdatesController {
  constructor(private readonly stays: StaysService) {}

  /** What changed in the rules during the guest's current stays at a building. */
  @Get()
  get(
    @CurrentUser() user: AuthUser,
    @Query({
      schema: ruleUpdatesQuerySchema,
      pipes: [StandardSchemaValidationPipe],
    })
    query: RuleUpdatesQuery,
  ): Promise<RuleUpdatesView> {
    return this.stays.ruleUpdates(user, query.buildingId);
  }
}
