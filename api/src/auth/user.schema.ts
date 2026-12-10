import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { UserRole } from '../common/decorators';

export type UserDocument = HydratedDocument<User>;

@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ required: true, trim: true, minlength: 2, maxlength: 80 })
  displayName: string;

  @Prop({
    required: true,
    trim: true,
    lowercase: true,
    minlength: 5,
    maxlength: 120,
  })
  email: string;

  @Prop({ required: true, select: false })
  passwordHash: string;

  @Prop({
    required: true,
    enum: ['student', 'teacher', 'admin'],
    default: 'student',
  })
  role: UserRole;

  @Prop({ required: true, default: true })
  active: boolean;

  createdAt: Date;
  updatedAt: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);

// Индекс 1: уникальный нормализованный email пользователя
UserSchema.index({ email: 1 }, { unique: true, name: 'idx_users_email_unique' });
UserSchema.index({ role: 1, active: 1 }, { name: 'idx_users_role_active' });
