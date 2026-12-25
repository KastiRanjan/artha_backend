import { Controller, Get } from '@nestjs/common';
import { Public } from 'src/common/decorators/public.decorator';

@Controller()
export class AppController {
  @Public()
  @Get('/health')
  health() {
    return {
      status: 200,
    };
  }

  @Public()
  @Get('')
  index() {
    return {
      message: 'hello world',
    };
  }
}
