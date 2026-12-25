import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

/**
 * Strictly restricts access to users whose canonical role name is 'superuser'.
 * Intentionally excludes 'administrator', 'admin', and all other roles.
 */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user = request?.user;
    if (!user) {
      throw new UnauthorizedException('Authentication required');
    }
    const roleName = String(user?.role?.name || '').trim().toLowerCase();
    if (roleName !== 'superuser') {
      throw new ForbiddenException(
        'Only superuser accounts can access this resource',
      );
    }
    return true;
  }
}
