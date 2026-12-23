import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor( ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey:  process.env.JWT_VERIFICATION_TOKEN_SECRET,
    });
  }

  async validate(payload: any) {
    // Invite links are signed with the same secret but carry only an email: they are not a login.
    if (!payload?.sub) {
      throw new UnauthorizedException();
    }
    return { id: payload.sub, username: payload.username, roles: payload.role };
  }
}
