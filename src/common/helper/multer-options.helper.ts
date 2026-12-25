import { HttpStatus } from '@nestjs/common';
import { existsSync, mkdirSync } from 'fs';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { v4 as uuid } from 'uuid';

import { CustomHttpException } from 'src/exception/custom-http.exception';
import { StatusCodesList } from 'src/common/constants/status-codes-list.constants';

const BLOCKED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.svg',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.php',
  '.exe',
  '.sh',
  '.bat',
  '.cmd',
  '.ps1',
  '.jsp',
  '.asp',
  '.aspx',
]);

export const multerOptionsHelper = (
  destinationPath: string,
  maxFileSize: number,
  allowedFileTypes: string[] = ['jpg', 'jpeg', 'png', 'gif', 'pdf', 'doc', 'docx']
) => ({
  limits: {
    fileSize: +maxFileSize
  },
  fileFilter: (req: any, file: any, cb: any) => {
    const ext = extname(file.originalname || '').toLowerCase();
    const extBare = ext.replace(/^\./, '');
    const normalizedAllowed = allowedFileTypes.map((t) => t.toLowerCase());
    const pattern = new RegExp(`\\/(${normalizedAllowed.join('|')})$`, 'i');

    if (
      !BLOCKED_EXTENSIONS.has(ext) &&
      (extBare === '' || normalizedAllowed.includes(extBare) || (extBare === 'docx' && normalizedAllowed.includes('doc')) || (extBare === 'jpeg' && normalizedAllowed.includes('jpg'))) &&
      file.mimetype.match(pattern)
    ) {
      cb(null, true);
    } else {
      cb(
        new CustomHttpException(
          `unsupportedFileType. Allowed types: ${allowedFileTypes.join(', ')}`,
          HttpStatus.BAD_REQUEST,
          StatusCodesList.UnsupportedFileType
        ),
        false
      );
    }
  },
  storage: diskStorage({
    destination: (req: any, file: any, cb: any) => {
      // Create folder if doesn't exist (recursively)
      if (!existsSync(destinationPath)) {
        mkdirSync(destinationPath, { recursive: true });
      }
      cb(null, destinationPath);
    },
    filename: (req: any, file: any, cb: any) => {
      cb(null, `${uuid()}${extname(file.originalname)}`);
    }
  })
});
