import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Query,
  Request
} from '@nestjs/common';
import { TasksService } from './tasks.service';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from 'src/common/guard/permission.guard';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { GetUser } from 'src/common/decorators/get-user.decorator';
import { UserEntity } from 'src/auth/entity/user.entity';
import { ImportTaskDto } from './dto/import-task.dto';
import { ImportTaskTemplateDto } from './dto/import-taskTemplate.dto';
import { BulkUpdateTaskDto } from './dto/bulk-update-task.dto';
import { MarkCompleteTaskDto } from './dto/mark-complete-task.dto';
import { FirstVerifyTaskDto } from './dto/first-verify-task.dto';
import { SecondVerifyTaskDto } from './dto/second-verify-task.dto';
import { CompleteAllProjectTasksDto } from './dto/complete-all-project-tasks.dto';

@ApiTags('tasks')
@UseGuards(JwtTwoFactorGuard, PermissionGuard)
@Controller('tasks')
@ApiBearerAuth()
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Post()
  create(@Body() createTaskDto: CreateTaskDto) {
    return this.tasksService.create(createTaskDto);
  }
  @Post('/add-bulk')
  addBulk(@Body() importTaskDto: ImportTaskDto) {
    return this.tasksService.addBulk(importTaskDto);
  }

  @Post('/add-bulk-list')
  addBulkList(@Body() importTaskTemplateDto: ImportTaskTemplateDto) {
    return this.tasksService.addBulkList(importTaskTemplateDto);
  }

  @Get()
  findAll(
    @Query('status') status?: 'open' | 'in_progress' | 'done',
    @Query('workingYearId') workingYearId?: string
  ) {
    return this.tasksService.findAll(status, workingYearId);
  }

  @Get('user')
  findUserTasks(@Request() req: any) {
    const userId = req.user.id;
    return this.tasksService.findUserTasksFromActiveProjects(userId);
  }

  @Get('project/:id')
  findOneByProjectId(@Param('id') id: string) {
    return this.tasksService.findOneByProjectId(id);
  }

  @Get('project/:pid/user/:uid')
  findTasksByProjectIdAndUserId(
    @Param('pid') projectId: string,
    @Param('uid') userId: string
  ) {
    return this.tasksService.findTasksByProjectIdAndUserId(projectId, userId);
  }

  @Get(':tid/project/:pid')
  findOneByProjectIdAndTaskId(
    @Param('pid') projectId: string,
    @Param('tid') taskId: string
  ) {
    return this.tasksService.findOneByProjectIdAndTaskId(projectId, taskId);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.tasksService.findOne(id);
  }

  @Patch('/bulk-update')
  bulkUpdate(@Body() bulkUpdateTaskDto: BulkUpdateTaskDto) {
    return this.tasksService.bulkUpdate(bulkUpdateTaskDto);
  }

  @Patch('/mark-complete')
  markComplete(@Body() markCompleteTaskDto: MarkCompleteTaskDto) {
    return this.tasksService.markTasksComplete(markCompleteTaskDto);
  }

  @Patch('/project/:projectId/complete-all')
  completeAllProjectTasks(
    @Param('projectId') projectId: string,
    @GetUser() user: UserEntity,
    @Body() completeAllProjectTasksDto: CompleteAllProjectTasksDto
  ) {
    return this.tasksService.completeAllProjectTasks(projectId, user, completeAllProjectTasksDto);
  }

  @Patch('/first-verify')
  firstVerify(
    @Body() firstVerifyTaskDto: FirstVerifyTaskDto,
    @GetUser() user: UserEntity,
  ) {
    return this.tasksService.firstVerifyTasks({
      ...firstVerifyTaskDto,
      firstVerifiedBy: user?.id || firstVerifyTaskDto.firstVerifiedBy,
    });
  }

  @Patch('/second-verify')
  secondVerify(
    @Body() secondVerifyTaskDto: SecondVerifyTaskDto,
    @GetUser() user: UserEntity,
  ) {
    return this.tasksService.secondVerifyTasks({
      ...secondVerifyTaskDto,
      secondVerifiedBy: user?.id || secondVerifyTaskDto.secondVerifiedBy,
    });
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() updateTaskDto: UpdateTaskDto,
    @GetUser() user?: UserEntity
  ) {
    return this.tasksService.update(id, updateTaskDto, user);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.tasksService.remove(id);
  }
}
