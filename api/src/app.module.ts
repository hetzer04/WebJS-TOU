import 'reflect-metadata';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Controller, Get, Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { MongooseModule } from '@nestjs/mongoose';
import { Request, Response } from 'express';
import { AuthModule } from './auth/auth.module';
import {
  createMaxDepthValidationRule,
  StudyResolver,
} from './graphql/study.graphql';
import { RealtimeModule } from './realtime/realtime.module';
import { StudyModule } from './study/study.module';

@Controller('api/v1')
export class HealthController {
  @Get('health')
  health() {
    return { status: 'ok', service: 'studytrack-api' };
  }
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () => ({
        uri:
          process.env.MONGODB_URI ??
          'mongodb://127.0.0.1:27017/studytrack?replicaSet=rs0',
        autoIndex: true,
      }),
    }),
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      path: '/graphql',
      autoSchemaFile: true,
      sortSchema: true,
      introspection: true,
      validationRules: [createMaxDepthValidationRule(5)],
      context: ({ req, res }: { req: Request; res: Response }) => ({ req, res }),
      formatError: (formattedError, error: any) => {
        const orig = error?.originalError;
        const customCode =
          typeof orig?.code === 'string'
            ? orig.code
            : (formattedError.extensions?.code ?? 'GRAPHQL_ERROR');
        const customStatus =
          typeof orig?.getStatus === 'function'
            ? orig.getStatus()
            : (formattedError.extensions?.httpStatus ?? 400);
        return {
          message: orig?.message ?? formattedError.message,
          extensions: {
            code: customCode,
            httpStatus: customStatus,
            fields: orig?.fields ?? formattedError.extensions?.fields,
          },
        };
      },
    }),
    AuthModule,
    RealtimeModule,
    StudyModule,
  ],
  controllers: [HealthController],
  providers: [StudyResolver],
})
export class AppModule {}
