import { HttpStatus, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcryptjs';
import { Model } from 'mongoose';
import { ApiException } from '../common/api-error';
import { AuthUser } from '../common/decorators';
import { validatePasswordStrength } from '../common/domain-rules';
import { LoginDto, RegisterDto } from './auth.dto';
import { User, UserDocument } from './user.schema';

const JWT_EXPIRES_SECONDS = 3600; // 60 минут согласно разделу 4.3 ТЗ

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    validatePasswordStrength(dto.password);

    const normalizedEmail = dto.email.trim().toLowerCase();
    const displayName = dto.displayName.trim();
    if (displayName.length < 2) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Имя пользователя слишком короткое',
        { displayName: 'Минимум 2 непробельных символа' },
      );
    }

    const existing = await this.userModel
      .findOne({ email: normalizedEmail })
      .select('_id')
      .lean();
    if (existing) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'EMAIL_ALREADY_EXISTS',
        'Пользователь с таким email уже зарегистрирован',
        { email: 'Email уже используется' },
      );
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const created = await this.userModel.create({
      displayName,
      email: normalizedEmail,
      passwordHash,
      role: 'student', // Регистрация всегда создает обычную роль student (раздел 4.1)
      active: true,
    });

    const user: AuthUser = {
      id: String(created._id),
      email: created.email,
      displayName: created.displayName,
      role: created.role,
    };

    const accessToken = await this.signToken(user);
    return {
      accessToken,
      expiresIn: JWT_EXPIRES_SECONDS,
      user,
    };
  }

  async login(dto: LoginDto) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const safeError = new ApiException(
      HttpStatus.UNAUTHORIZED,
      'INVALID_CREDENTIALS',
      'Неверный email или пароль',
    );

    if (Buffer.byteLength(dto.password, 'utf8') > 72) {
      throw safeError;
    }

    const userDoc = await this.userModel
      .findOne({ email: normalizedEmail })
      .select('+passwordHash');

    if (!userDoc) {
      // Имитация работы bcrypt для защиты от тайминг-перебора и единое безопасное сообщение
      await bcrypt.compare(
        dto.password,
        '$2a$10$CwTycUXWue0Thq9StjUM0uJ8h2c0f6G2b7kF4O9N8q1T1aK6m8u7S',
      );
      throw safeError;
    }

    const matches = await bcrypt.compare(dto.password, userDoc.passwordHash);
    if (!matches) {
      throw safeError;
    }

    if (!userDoc.active) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_DISABLED',
        'Учетная запись деактивирована',
      );
    }

    const user: AuthUser = {
      id: String(userDoc._id),
      email: userDoc.email,
      displayName: userDoc.displayName,
      role: userDoc.role,
    };

    const accessToken = await this.signToken(user);
    return {
      accessToken,
      expiresIn: JWT_EXPIRES_SECONDS,
      user,
    };
  }

  async verifySocketToken(token: string): Promise<AuthUser | null> {
    try {
      const payload = await this.jwtService.verifyAsync<{ sub: string }>(token);
      const user = await this.userModel
        .findById(payload.sub)
        .select('_id email displayName role active')
        .lean();
      if (!user || !user.active) {
        return null;
      }
      return {
        id: String(user._id),
        email: user.email,
        displayName: user.displayName,
        role: user.role,
      };
    } catch {
      return null;
    }
  }

  private async signToken(user: AuthUser): Promise<string> {
    return this.jwtService.signAsync(
      { sub: user.id, role: user.role },
      { expiresIn: JWT_EXPIRES_SECONDS },
    );
  }
}
