import { InjectModel } from '@nestjs/mongoose';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Model, Types } from 'mongoose';
import { Server, Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { AuthUser } from '../common/decorators';
import {
  Course,
  CourseDocument,
  Enrollment,
  EnrollmentDocument,
} from '../study/study.schemas';

@WebSocketGateway({
  cors: {
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      const allowed = (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
        .split(',')
        .map((s) => s.trim());
      if (!origin || allowed.includes(origin) || allowed.includes('*')) {
        callback(null, true);
      } else {
        callback(new Error('CORS blocked'));
      }
    },
    credentials: true,
  },
})
export class RealtimeGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  constructor(
    private readonly authService: AuthService,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(Enrollment.name)
    private readonly enrollmentModel: Model<EnrollmentDocument>,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const rawAuth =
      (client.handshake.auth?.token as string | undefined) ??
      this.extractBearer(client.handshake.headers?.authorization);

    if (!rawAuth) {
      client.emit('socket.error', {
        code: 'UNAUTHORIZED',
        message: 'Требуется JWT для подключения к Socket',
      });
      client.disconnect(true);
      return;
    }

    const user = await this.authService.verifySocketToken(rawAuth);
    if (!user) {
      client.emit('socket.error', {
        code: 'TOKEN_EXPIRED_OR_INVALID',
        message: 'Авторизация истекла или аккаунт отключен',
      });
      client.disconnect(true);
      return;
    }

    client.data.user = user;
    await client.join(`user:${user.id}`);
    client.emit('socket.ready', { userId: user.id, role: user.role });
  }

  @SubscribeMessage('course:subscribe')
  async handleCourseSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { courseId?: string },
  ) {
    const caller = client.data.user as AuthUser | undefined;
    const rawToken =
      (client.handshake.auth?.token as string | undefined) ??
      this.extractBearer(client.handshake.headers?.authorization);

    if (!caller || !rawToken) {
      client.disconnect(true);
      return { ok: false, code: 'UNAUTHORIZED' };
    }

    // Повторная проверка актуальности токена и активности аккаунта (раздел 4.5 и 9.2)
    const verifiedUser = await this.authService.verifySocketToken(rawToken);
    if (!verifiedUser) {
      client.disconnect(true);
      return { ok: false, code: 'UNAUTHORIZED' };
    }

    const courseId = payload?.courseId;
    if (!courseId || !Types.ObjectId.isValid(courseId)) {
      return { ok: false, code: 'INVALID_OBJECT_ID' };
    }

    const course = await this.courseModel
      .findById(courseId)
      .select('_id teacherId')
      .lean();
    if (!course) {
      return { ok: false, code: 'NOT_FOUND' };
    }

    let allowed = verifiedUser.role === 'admin';
    if (!allowed && String(course.teacherId) === verifiedUser.id) {
      allowed = true;
    }
    if (!allowed && verifiedUser.role === 'student') {
      const enrollment = await this.enrollmentModel
        .findOne({
          courseId: new Types.ObjectId(courseId),
          studentId: new Types.ObjectId(verifiedUser.id),
          status: 'active',
        })
        .select('_id')
        .lean();
      allowed = Boolean(enrollment);
    }

    if (!allowed) {
      return { ok: false, code: 'FORBIDDEN_COURSE_ROOM' };
    }

    await client.join(`course:${courseId}`);
    return { ok: true, room: `course:${courseId}` };
  }

  emitSubmissionCreated(params: {
    submissionId: string;
    assignmentId: string;
    courseId: string;
    versionNumber: number;
    isLate: boolean;
    studentId: string;
    teacherId: string;
  }): void {
    if (!this.server) return;
    const eventPayload = {
      type: 'submission.created' as const,
      submissionId: params.submissionId,
      assignmentId: params.assignmentId,
      courseId: params.courseId,
      versionNumber: params.versionNumber,
      isLate: params.isLate,
      timestamp: new Date().toISOString(),
    };
    // Раздел 9: submission.created — только автору и преподавателю курса (без общего broadcast)
    const recipients = new Set([
      `user:${params.studentId}`,
      `user:${params.teacherId}`,
    ]);
    for (const room of recipients) {
      this.server.to(room).emit('submission.created', eventPayload);
    }
  }

  emitGradeChanged(params: {
    submissionId: string;
    assignmentId: string;
    courseId: string;
    versionNumber: number;
    score: number;
    studentId: string;
    teacherId: string;
  }): void {
    if (!this.server) return;
    const eventPayload = {
      type: 'grade.changed' as const,
      submissionId: params.submissionId,
      assignmentId: params.assignmentId,
      courseId: params.courseId,
      versionNumber: params.versionNumber,
      score: params.score,
      timestamp: new Date().toISOString(),
    };
    // Раздел 9: grade.changed — только владельцу работы и преподавателю
    const recipients = new Set([
      `user:${params.studentId}`,
      `user:${params.teacherId}`,
    ]);
    for (const room of recipients) {
      this.server.to(room).emit('grade.changed', eventPayload);
    }
  }

  async revokeCourseMembership(studentId: string, courseId: string): Promise<void> {
    if (!this.server) return;
    const sockets = await this.server.in(`user:${studentId}`).fetchSockets();
    for (const sock of sockets) {
      sock.leave(`course:${courseId}`);
    }
    this.server.to(`user:${studentId}`).emit('membership.revoked', {
      type: 'membership.revoked',
      courseId,
      timestamp: new Date().toISOString(),
    });
  }

  async disconnectUser(userId: string): Promise<void> {
    if (!this.server) return;
    const sockets = await this.server.in(`user:${userId}`).fetchSockets();
    for (const sock of sockets) {
      sock.disconnect(true);
    }
  }

  private extractBearer(header?: string): string | undefined {
    if (!header || !header.startsWith('Bearer ')) {
      return undefined;
    }
    return header.slice(7).trim();
  }
}
