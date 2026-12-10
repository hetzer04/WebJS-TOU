import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'Алия Сарсенова', minLength: 2, maxLength: 80 })
  @IsString({ message: 'Имя должно быть строкой' })
  @Length(2, 80, { message: 'Имя должно быть от 2 до 80 символов' })
  displayName: string;

  @ApiProperty({ example: 'aliya.student@studytrack.kz' })
  @IsEmail({}, { message: 'Введите корректный email' })
  @Length(5, 120, { message: 'Email должен быть от 5 до 120 символов' })
  email: string;

  @ApiProperty({ example: 'StudentPass2026!', minLength: 10, maxLength: 72 })
  @IsString({ message: 'Пароль должен быть строкой' })
  @Length(10, 72, { message: 'Пароль должен содержать от 10 до 72 символов' })
  password: string;
}

export class LoginDto {
  @ApiProperty({ example: 'teacher@studytrack.kz' })
  @IsEmail({}, { message: 'Введите корректный email' })
  email: string;

  @ApiProperty({ example: 'TeacherPass2026!' })
  @IsString({ message: 'Пароль должен быть строкой' })
  @Length(1, 72, { message: 'Введите пароль' })
  password: string;
}
