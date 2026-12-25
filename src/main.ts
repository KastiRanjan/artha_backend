import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { useContainer } from 'class-validator';
import helmet from 'helmet';
import {
  DocumentBuilder,
  SwaggerCustomOptions,
  SwaggerModule
} from '@nestjs/swagger';
import * as cookieParser from 'cookie-parser';
import { WINSTON_MODULE_NEST_PROVIDER } from 'nest-winston';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from 'src/app.module';
import * as dotenv from 'dotenv';
import * as express from 'express';

dotenv.config();

async function bootstrap() {
  const port = process.env.PORT || process.env.SERVER_PORT || 7777;
  const app = await NestFactory.create(AppModule);

  // Increase body limit to handle large payloads
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // Dynamic configuration based on environment
  const isProduction = process.env.NODE_ENV === 'production';
  const isCloudflareSetup = process.env.FRONTEND_URL?.includes('https://') || process.env.BACKEND_URL?.includes('https://');
  const isLocalhost = process.env.FRONTEND_URL?.includes('localhost') || process.env.BACKEND_URL?.includes('localhost');

  // Dynamic CORS origins based on environment
  const corsOrigins = [];

  // Add configured URLs from environment
  if (process.env.FRONTEND_URL) {
    corsOrigins.push(process.env.FRONTEND_URL);

    // Also add client subdomain for client portal
    // If FRONTEND_URL is https://task.artha.com.np, add https://client.artha.com.np
    try {
      const frontendUrl = new URL(process.env.FRONTEND_URL);
      const hostParts = frontendUrl.hostname.split('.');
      if (hostParts.length >= 2) {
        // Replace first subdomain with 'client' or add 'client' prefix
        const clientSubdomain = process.env.CLIENT_SUBDOMAIN || 'client';
        if (hostParts[0] === 'task' || hostParts[0] === 'app' || hostParts[0] === 'www') {
          hostParts[0] = clientSubdomain;
        } else {
          hostParts.unshift(clientSubdomain);
        }
        const clientOrigin = `${frontendUrl.protocol}//${hostParts.join('.')}`;
        if (!corsOrigins.includes(clientOrigin)) {
          corsOrigins.push(clientOrigin);
        }
      }
    } catch (e) {
      console.log('Could not parse FRONTEND_URL for client subdomain');
    }
  }

  // Explicitly add CLIENT_PORTAL_URL if provided
  if (process.env.CLIENT_PORTAL_URL) {
    corsOrigins.push(process.env.CLIENT_PORTAL_URL);
  }

  if (process.env.BACKEND_URL) {
    corsOrigins.push(process.env.BACKEND_URL);
  }

  // Add localhost origins for development
  if (!isProduction || isLocalhost) {
    corsOrigins.push(
      'http://localhost:5173',
      'http://localhost:5174',
      'http://localhost:3000',
      'http://localhost:4173',
      'http://127.0.0.1:5173',
      'http://192.168.18.58:5173'
    );
  }

  // Add custom headers for MCP auth
  app.enableCors({
    origin: corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    credentials: true, // Essential for cookies
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'Accept',
      'Origin',
      'Cookie',
      'X-MCP-API-Key',
      'X-MCP-API-Secret',
      'Mcp-Session-Id',
    ],
    exposedHeaders: ['Set-Cookie', 'Mcp-Session-Id'], // Allow frontend to see Set-Cookie headers
    optionsSuccessStatus: 200 // For legacy browser support
  });

  const allowedFrameAncestors = [
    "'self'",
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:3000',
    ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
  ];

  // Security middleware - configure helmet based on environment
  const helmetConfig: any = {
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    frameguard: false,
  };

  // Add CSP only for production or HTTPS setups
  if (isProduction || isCloudflareSetup) {
    helmetConfig.contentSecurityPolicy = {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "https:"],
        frameAncestors: allowedFrameAncestors,
        connectSrc: [
          "'self'",
          ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
          ...(process.env.BACKEND_URL ? [process.env.BACKEND_URL] : [])
        ]
      }
    };
  } else {
    helmetConfig.contentSecurityPolicy = false;
  }

  app.use(helmet(helmetConfig));

  // Cookie parser middleware
  app.use(cookieParser());

  app.useLogger(app.get(WINSTON_MODULE_NEST_PROVIDER));

  const enableSwagger =
    !isProduction || process.env.ENABLE_SWAGGER === 'true';
  if (enableSwagger) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Artha API')
      .setDescription('The Artha API description')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const customOptions: SwaggerCustomOptions = {
      swaggerOptions: {
        persistAuthorization: true
      },
      customSiteTitle: 'Artha API'
    };
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api-docs', app, document, {
      ...customOptions,
      customCss:
        'https://cdnjs.cloudflare.com/ajax/libs/swagger-ui/4.1.0/swagger-ui.min.css'
    });
  }

  useContainer(app.select(AppModule), {
    fallbackOnErrors: true
  });

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidUnknownValues: false
    })
  );

  // Add debug logging for better troubleshooting
  console.log('🚀 Starting NestJS server...');
  console.log(`📍 Port: ${port}`);
  console.log(`🌐 Environment: ${process.env.NODE_ENV}`);
  console.log(`� Setup Type: ${isCloudflareSetup ? 'Cloudflare Tunnel' : 'Localhost'}`);
  console.log(`�🔗 Frontend URL: ${process.env.FRONTEND_URL}`);
  console.log(`🔗 Backend URL: ${process.env.BACKEND_URL}`);
  console.log(`🍪 Cookie Domain: ${process.env.COOKIE_DOMAIN || 'Not set'}`);
  console.log(`🔒 SameSite: ${process.env.IS_SAME_SITE}`);
  console.log(`📡 CORS Origins:`, corsOrigins);
  console.log(`🛡️  Security (CSP): ${isProduction || isCloudflareSetup ? 'Enabled' : 'Disabled'}`);

  await app.listen(port);
  console.log(`✅ Application listening on port: ${port}`);
  console.log(`📚 Swagger docs available at: http://localhost:${port}/api-docs`);

  if (isCloudflareSetup) {
    console.log(`🌐 Public access via: ${process.env.BACKEND_URL}/api-docs`);
  }

  // Seed email templates for attendance reminders
  try {
    const { EmailTemplateSeederService } = await import('./email-template/email-template-seeder.service');
    const seederService = app.get(EmailTemplateSeederService);
    await seederService.seedAttendanceTemplates();
  } catch (error) {
    console.error('❌ Failed to seed email templates:', error.message);
  }
}

bootstrap();
