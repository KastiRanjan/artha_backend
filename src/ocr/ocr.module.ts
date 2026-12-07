import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from 'src/customers/entities/customer.entity';
import { UserEntity } from 'src/auth/entity/user.entity';
import { NotificationModule } from 'src/notification/notification.module';
import { OcrApiKey } from './entities/ocr-api-key.entity';
import { OcrBatch } from './entities/ocr-batch.entity';
import { OcrDocument } from './entities/ocr-document.entity';
import { OcrController } from './ocr.controller';
import { GeminiOcrService } from './services/gemini-ocr.service';
import { KeyRotationService } from './services/key-rotation.service';
import { OcrCryptoService } from './services/ocr-crypto.service';
import { OcrWorkerService } from './services/ocr-worker.service';
import { OcrService } from './services/ocr.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      OcrApiKey,
      OcrBatch,
      OcrDocument,
      Customer,
      UserEntity
    ]),
    NotificationModule
  ],
  controllers: [OcrController],
  providers: [
    OcrCryptoService,
    KeyRotationService,
    GeminiOcrService,
    OcrWorkerService,
    OcrService
  ],
  exports: [OcrService]
})
export class OcrModule {}
