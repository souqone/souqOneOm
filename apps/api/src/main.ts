import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory, Reflector } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { applyBodyParsers } from './common/utils/body-parser.util';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import {
  ALL_STRUCTURED_VALIDATION_DTOS,
  createAppValidationPipe,
} from './common/pipes/validation-field-errors';
import { SanitizeInterceptor } from './common/interceptors/sanitize.interceptor';
import { NormalizeImagesInterceptor } from './common/interceptors/normalize-images.interceptor';
import { RedisIoAdapter } from './common/adapters/redis-io.adapter';
import { validateProductionEnv } from './config/env.validator';
import { createCorsOptions } from './config/cors.config';
import { homeCompression } from './common/http/home-compression';
import { setupSwagger } from './config/swagger.config';
import { UPLOADS_DIR } from './uploads/uploads-dir';
import { registerShutdownDeadline } from './common/shutdown/shutdown-deadline';

async function bootstrap() {
  validateProductionEnv();
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  // Express 5 defaults to 'simple'; keep 'extended' so key[]=a&key[]=b, repeated keys, and CSV all work
  app.set('query parser', 'extended');

  // Redis Socket.IO Adapter for horizontal scaling
  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  // M-8: trust the first proxy hop so req.ip / X-Forwarded-For reflects the real client IP
  app.set('trust proxy', 1);

  // gzip for the home feed routes only (see home-compression.ts)
  app.use(homeCompression());

  // Set JSON & URL-encoded payload limits (2MB) while preserving rawBody for Webhooks
  applyBodyParsers(app);

  // Strict CORS Allowlist (shared with ChatGateway)
  app.enableCors(createCorsOptions());

  // أنبوب التحقق الشامل
  app.useGlobalPipes(createAppValidationPipe(ALL_STRUCTURED_VALIDATION_DTOS));

  // فلتر الأخطاء الشامل
  app.useGlobalFilters(new GlobalExceptionFilter());

  // حماية شاملة ضد تسريب البيانات الحساسة
  const reflector = app.get(Reflector);
  app.useGlobalInterceptors(new SanitizeInterceptor(reflector), new NormalizeImagesInterceptor());

  // Serve uploaded files statically at /uploads/*
  app.useStaticAssets(UPLOADS_DIR, {
    prefix: '/uploads/',
  });

  // بادئة API مع إصدار
  app.setGlobalPrefix('api/v1');

  setupSwagger(app);

  app.enableShutdownHooks(['SIGTERM', 'SIGINT']);
  registerShutdownDeadline({ logger });

  const port = process.env.PORT || process.env.API_PORT || 4000;
  await app.listen(port);

  logger.log(`كار وان API يعمل على: http://localhost:${port}/api/v1`);
}

bootstrap();
