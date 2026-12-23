import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Permission } from './permissions';

export const PERMISSIONS_KEY = 'permissions';
export const IS_PUBLIC_KEY = 'isPublic';
export const PENDING_PASSWORD_KEY = 'pendingPassword';

/** Exige todas as permissões listadas. */
export const RequirePermissions = (...p: Permission[]) => SetMetadata(PERMISSIONS_KEY, p);
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
/** Liberado também para quem ainda não criou a própria senha (primeiro acesso). */
export const AllowPendingPassword = () => SetMetadata(PENDING_PASSWORD_KEY, true);

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: string;
  permissions: Permission[];
  mustChangePassword?: boolean;
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});
