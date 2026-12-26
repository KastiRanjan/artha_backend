import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EffectivePermissionService } from 'src/permission/services/effective-permission.service';
import { LessThanOrEqual, MoreThanOrEqual, Repository, Between, In } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { UserEntity } from 'src/auth/entity/user.entity';
import { Project } from 'src/projects/entities/project.entity';
import { ProjectTimelineService } from 'src/projects/project-timeline.service';
import { CreateWorklogDto, CreateWorklogListDto } from './dto/create-worklog.dto';
import { Worklog } from './entities/worklog.entity';
import { UpdateWorklogDto } from './dto/update-worklog.dto';
import { Task } from 'src/tasks/entities/task.entity';
import { NotificationService } from 'src/notification/notification.service';
import { NotificationType } from 'src/notification/enums/notification-type.enum';
import { LeaveService } from 'src/leave/leave.service';
import { HolidayService } from 'src/holiday/holiday.service';
import moment = require('moment');

@Injectable()
export class WorklogService {
  constructor(
    @InjectRepository(Worklog) private worklogRepository: Repository<Worklog>,
    @InjectRepository(UserEntity) private userRepository: Repository<UserEntity>,
    @InjectRepository(Project) private projectRepository: Repository<Project>,
    @InjectRepository(Task) private taskRepository: Repository<Task>,
    private readonly notificationService: NotificationService,
  private readonly projectTimelineService: ProjectTimelineService,
  private readonly leaveService: LeaveService,
  private readonly holidayService: HolidayService
  ) { }

  async create(createWorklogDto: any, user: UserEntity) {
	const worklogs = [];
	// Hoist leaves & holidays outside the loop to eliminate severe N+1 full-table scans
	const [approvedLeaves, allHolidays] = await Promise.all([
	  this.leaveService.findAll('approved'),
	  this.holidayService.findAll(),
	]);
	const holidayDates = allHolidays.map(h => h.date);

	for (const worklogDto of createWorklogDto) {
	  const { projectId, taskId, startTime, endTime, ...worklogData } = worklogDto;
	  // Fetch the associated entities
	  const task = await this.taskRepository.findOne({ where: { id: taskId }, relations: ['project', 'parentTask'] });
	  // Derive projectId from task if not provided
	  const actualProjectId = projectId || task?.project?.id;
	  const project = await this.projectRepository.findOne({ where: { id: actualProjectId }, relations: ['projectLead'] });
	  if (!task) throw new NotFoundException(`Task with ID ${taskId} not found`);
	  if (!project) throw new NotFoundException(`Project with ID ${actualProjectId} not found`);
	  if (project.status !== 'active') throw new BadRequestException(`Worklogs can only be added to active projects. This project is ${project.status}.`);
	  // Check worklog permissions based on project settings
	  const isSubtask = task.parentTask !== null;
	  const isMainTask = task.taskType === 'story' && task.parentTask === null;
	  if (!project.allowSubtaskWorklog && isSubtask) throw new BadRequestException('Worklog is not allowed for subtasks in this project. Only main tasks (stories) can have worklogs.');
	  if (!project.allowSubtaskWorklog && !isMainTask) throw new BadRequestException('Only main tasks (stories) can have worklogs in this project.');
	  // Convert provided times to proper Date objects and handle timezone
	  let worklogStartTime: Date;
	  let worklogEndTime: Date;
	  if (startTime && endTime) {
	    worklogStartTime = new Date(startTime);
	    worklogEndTime = new Date(endTime);
	    if (worklogEndTime <= worklogStartTime) {
	      throw new BadRequestException('End time must be after start time.');
	    }
	  } else {
	    const now = new Date();
	    worklogStartTime = now;
	    worklogEndTime = now;
	  }
	  // Block if user is on approved leave for any part of the worklog date range
	  const worklogStart = moment(worklogStartTime).utcOffset('+05:45').format('YYYY-MM-DD');
	  const worklogEnd = moment(worklogEndTime).utcOffset('+05:45').format('YYYY-MM-DD');
	  const onLeave = approvedLeaves.some(leave => leave.user?.id === user.id && worklogStart <= leave.endDate && worklogEnd >= leave.startDate);
	  if (onLeave) throw new BadRequestException('You are on leave during this worklog period. Worklog is not allowed.');
	  // Block if any day in the worklog range is a holiday
	  let isHoliday = false;
	  let current = moment(worklogStart).utcOffset('+05:45');
	  const end = moment(worklogEnd).utcOffset('+05:45');
	  while (current.isSameOrBefore(end)) {
	    if (holidayDates.includes(current.format('YYYY-MM-DD'))) {
	      isHoliday = true;
	      break;
	    }
	    current.add(1, 'day');
	  }
	  if (isHoliday) throw new BadRequestException('Worklog is not allowed on holidays.');
	  // Check for overlapping worklogs using the actual worklog times
	  const worklogDate = moment(worklogStartTime).utcOffset('+05:45').format('YYYY-MM-DD');
	  const startOfDay = moment(worklogDate).utcOffset('+05:45').startOf('day').utc().toDate();
	  const endOfDay = moment(worklogDate).utcOffset('+05:45').endOf('day').utc().toDate();
	  const existingWorklogs = await this.worklogRepository.find({
	    where: { user: user.id, startTime: Between(startOfDay, endOfDay) },
	  });
	  const hasOverlap = existingWorklogs.some(existingWorklog => {
	    const existingStart = new Date(existingWorklog.startTime);
	    const existingEnd = new Date(existingWorklog.endTime);
	    return (
	      (worklogStartTime < existingEnd && worklogEndTime > existingStart) ||
	      (worklogStartTime.getTime() === existingStart.getTime()) ||
	      (worklogEndTime.getTime() === existingEnd.getTime())
	    );
	  });
	  if (hasOverlap) throw new BadRequestException(`Overlapping worklog found on ${worklogDate}. Please check your existing worklogs for this date.`);
	  // Create a new worklog instance with the proper times
	  const now = new Date();
	  const worklog = this.worklogRepository.create({
	    ...worklogData,
	    user,
	    createdBy: user.id,
	    task,
	    project,
	    startTime: worklogStartTime,
	    endTime: worklogEndTime,
	    status: 'requested',
	    requestedAt: now,
	    requestTo: worklogDto.requestTo || null 
	  });
	  worklogs.push(worklog);
	}

    // Save all worklogs to the database at once
    const savedWorklogs = await this.worklogRepository.save(worklogs);
    
    // Send notification to requestTo user for each worklog if present
    for (let i = 0; i < savedWorklogs.length; i++) {
      const worklog = savedWorklogs[i];
      if (worklog.requestTo) {
          await this.notificationService.create({
            message: `Worklog has been requested by user ${user.name}`,
            users: [worklog.requestTo],
            type: NotificationType.WORKLOG,
            link: `/worklogs-all?tab=incoming-requested&worklogId=${worklog.id}`,
            metadata: {
              module: 'worklog',
              worklogId: worklog.id,
              status: 'requested',
              isIncoming: true,
              requesterId: user.id,
              requesterName: user.name,
            },
          });
      }
    }
    
    // Log worklog addition in project timeline and update task status
    for (const worklog of savedWorklogs) {
      // Ensure task.project is loaded
      let taskWithProject = worklog.task;
      if (!taskWithProject.project) {
        taskWithProject = await this.taskRepository.findOne({
          where: { id: worklog.task.id },
          relations: ['project']
        });
      }
      
      // Update task status to in_progress if it's currently 'open'
      if (taskWithProject.status === 'open') {
        taskWithProject.status = 'in_progress';
        await this.taskRepository.save(taskWithProject);
        
        // Add a log entry for the status change
        await this.projectTimelineService.log({
          projectId: taskWithProject.project.id,
          userId: user.id,
          action: 'task_status_changed',
          details: `Task '${taskWithProject.name}' status changed from 'open' to 'in_progress' after worklog addition.`
        });
      }
      
      await this.projectTimelineService.log({
        projectId: taskWithProject.project.id,
        userId: user.id,
        action: 'worklog_added',
        details: `Worklog added for task '${taskWithProject.name}' by user '${user.name}'.`
      });

      // Track project firstWorklogAt for Day Counter & Open/Active separation
      const projId = taskWithProject.project?.id || (worklog.project as any)?.id;
      if (projId) {
        const proj = await this.projectRepository.findOne({ where: { id: projId } });
        if (proj && !proj.firstWorklogAt) {
          proj.firstWorklogAt = worklog.startTime || worklog.createdAt || new Date();
          await this.projectRepository.save(proj);
        }
      }
    }
    return savedWorklogs;
  }



  async findAll(user: UserEntity, status?: 'open' | 'approved' | 'rejected' | 'pending' | 'requested', workingYearId?: string) {
    const whereCondition: any = { user: { id: user.id } };
    if (status) {
      whereCondition.status = status;
    }
    if (workingYearId && workingYearId !== 'all') {
      whereCondition.project = { workingYearId };
    }
    const worklogs = await this.worklogRepository.find({
      relations: ['user', 'task', 'task.project'],
      where: whereCondition,
      order: {
        createdAt: 'DESC'
      }
    });
    // Filter out worklogs whose project status is 'signed_off' or 'completed'
    const filteredWorklogs = worklogs.filter(wl => {
      const projectStatus = wl.task?.project?.status;
      return projectStatus !== 'signed_off' && projectStatus !== 'completed';
    });
    // Populate approvedBy, requestTo, rejectBy with user objects
    await this.populateUsers(filteredWorklogs);
    return filteredWorklogs;
  }

  
  async findRequest(user: UserEntity, status?: 'open' | 'approved' | 'rejected' | 'pending' | 'requested', workingYearId?: string) {
    let whereCondition: any = {};
    if (status === 'approved' || status === 'rejected') {
      whereCondition = { requestTo: user.id, status };
    } else {
      // default to requested and others
      whereCondition = { requestTo: user.id };
      if (status) {
        whereCondition.status = status;
      }
    }
    if (workingYearId && workingYearId !== 'all') {
      whereCondition.project = { workingYearId };
    }
    const worklogs = await this.worklogRepository.find({
      relations: ['user', 'task', 'task.project'],
      where: whereCondition,
      order: {
        createdAt: 'DESC'
      }
    });
    await this.populateUsers(worklogs);
    return worklogs;
  }

  async findOne(id: string) {
    const worklog = await this.worklogRepository.findOne({
      relations: ['task', 'task.project.users','task.project'],
      where: { id }
    });
    if (!worklog) {
      throw new NotFoundException(`Worklog with ID ${id} not found`);
    }
    if (worklog.approvedBy) {
      (worklog as any).approvedByUser = await this.userRepository.findOne({ where: { id: worklog.approvedBy } });
    }
    if (worklog.requestTo) {
      (worklog as any).requestToUser = await this.userRepository.findOne({ where: { id: worklog.requestTo } });
    }
    if (worklog.rejectBy) {
      (worklog as any).rejectByUser = await this.userRepository.findOne({ where: { id: worklog.rejectBy } });
    }
    return worklog;
  }


  async findByTaskId(id: string) {
    const worklogs = await this.worklogRepository.find({
      where: { task: { id } },
      relations: ['user', 'task', 'task.project', 'task.parentTask'],
      order: {
        createdAt: 'DESC'
      },
    });
    if (!worklogs || worklogs.length === 0) {
      throw new NotFoundException(`No worklogs found for task ID ${id}`);
    }
    await this.populateUsers(worklogs);
    return worklogs;
  }

  async checkWorklogAllowed(taskId: string) {
    const task = await this.taskRepository.findOne({ 
      where: { id: taskId }, 
      relations: ['project', 'parentTask'] 
    });
    
    if (!task) {
      throw new NotFoundException(`Task with ID ${taskId} not found`);
    }
    
    if (!task.project) {
      throw new NotFoundException(`Project not found for task ID ${taskId}`);
    }

    const isSubtask = task.parentTask !== null;
    const isMainTask = task.taskType === 'story' && task.parentTask === null;
    
    // Check if worklog is allowed based on project settings
    const allowWorklog = task.project.allowSubtaskWorklog || isMainTask;
    
    return {
      allowed: allowWorklog,
      reason: allowWorklog 
        ? 'Worklog is allowed for this task' 
        : isSubtask 
          ? 'Worklog is not allowed for subtasks in this project' 
          : 'Only main tasks (stories) can have worklogs in this project',
      isSubtask,
      isMainTask,
      projectAllowsSubtaskWorklog: task.project.allowSubtaskWorklog
    };
  }

  async update(id: string, updateWorklogDto: UpdateWorklogDto, user: UserEntity) {
    // Always load user relation for notification
    const worklog = await this.worklogRepository.findOne({
      where: { id },
      relations: ['user']
    });
    if (!worklog) {
      throw new NotFoundException(`Worklog with ID ${id} not found`);
    }
    if (user) {
      const effectiveAttributes =
        await EffectivePermissionService.loadEffectiveAttributesForUser(
          this.worklogRepository.manager,
          user
        );
      EffectivePermissionService.assertCanEditRecord({
        user,
        moduleKey: 'worklogs',
        record: worklog as any,
        payload: updateWorklogDto as any,
        effectiveAttributes
      });
    }
    
    // Update status timestamp based on status
    if (updateWorklogDto.status) {
      const now = new Date();
      if (updateWorklogDto.status === 'approved') {
        worklog.approvedAt = now;
        worklog.approvedBy = user.id;
        // Send notification to requester
        if (worklog.requestTo) {
          const approver = await this.userRepository.findOne({ where: { id: user.id } });
          await this.notificationService.create({
            message: `Worklog has been approved by user ${approver?.name || user.id}`,
            users: [worklog.user.id],
            type: NotificationType.WORKLOG,
            link: `/worklogs-all?tab=approved&worklogId=${worklog.id}`,
            metadata: {
              module: 'worklog',
              worklogId: worklog.id,
              status: 'approved',
              approverId: user.id,
              approverName: approver?.name || user.name,
            },
          });
        }
      } else if (updateWorklogDto.status === 'rejected') {
        worklog.rejectedAt = now;
        worklog.rejectedRemark = updateWorklogDto.rejectedRemark || '';
        worklog.rejectBy = user.id;
        // Send notification to requester
        if (worklog.requestTo) {
          const rejector = await this.userRepository.findOne({ where: { id: user.id } });
          await this.notificationService.create({
            message: `Worklog has been rejected by user ${rejector?.name || user.id}`,
            users: [worklog.user.id],
            type: NotificationType.WORKLOG,
            link: `/worklogs-all?tab=rejected&worklogId=${worklog.id}`,
            metadata: {
              module: 'worklog',
              worklogId: worklog.id,
              status: 'rejected',
              rejectorId: user.id,
              rejectorName: rejector?.name || user.name,
              remark: updateWorklogDto.rejectedRemark || '',
            },
          });
        }
      } else if (updateWorklogDto.status === 'requested') {
        worklog.requestedAt = now;
      }
    }
    
    // Permission check for editing worklog date
    if (updateWorklogDto.date && worklog.startTime) {
      // Check if user has permission for PATCH /worklogs/:id and 'edit_worklog_date'
      const hasRoutePermission = user?.role?.permission?.some(
        (perm: any) => perm.path === '/worklogs/:id' && perm.method === 'patch'
      );
      const hasEditDatePermission = user?.role?.permission?.some(
        (perm: any) => perm.name === 'edit_worklog_date'
      );
      if (!hasRoutePermission || !hasEditDatePermission) {
        throw new BadRequestException('You do not have permission to edit the worklog date.');
      }
      // If allowed, update the date (startTime/endTime)
      const newDate = updateWorklogDto.date;
      // Update startTime and endTime to new date, keeping time
      const startTime = new Date(worklog.startTime);
      const endTime = new Date(worklog.endTime);
      const newStart = new Date(newDate);
      newStart.setHours(startTime.getHours(), startTime.getMinutes(), startTime.getSeconds(), startTime.getMilliseconds());
      const newEnd = new Date(newDate);
      newEnd.setHours(endTime.getHours(), endTime.getMinutes(), endTime.getSeconds(), endTime.getMilliseconds());
      worklog.startTime = newStart;
      worklog.endTime = newEnd;
    }
    
    // Handle taskId update
    if (updateWorklogDto.taskId) {
      const task = await this.taskRepository.findOne({ where: { id: updateWorklogDto.taskId } });
      if (!task) throw new NotFoundException(`Task with ID ${updateWorklogDto.taskId} not found`);
      worklog.task = task;
    }
    
    // Handle userId update
    if (updateWorklogDto.userId) {
      const user = await this.userRepository.findOne({ where: { id: updateWorklogDto.userId } });
      if (!user) throw new NotFoundException(`User with ID ${updateWorklogDto.userId} not found`);
      worklog.user = user;
    }
    
    // Handle requestTo update
    if (updateWorklogDto.requestTo) {
      worklog.requestTo = updateWorklogDto.requestTo;
    }
    
    // Assign other fields except date
    Object.keys(updateWorklogDto).forEach(key => {
      if (key !== 'date') {
        (worklog as any)[key] = (updateWorklogDto as any)[key];
      }
    });
    
    return this.worklogRepository.save(worklog);
  }

  async findByUserAndDate(userId: string, date: string) {
    const startOfDay = moment(date).startOf('day').toDate();
    const endOfDay = moment(date).endOf('day').toDate();
    const worklogs = await this.worklogRepository.find({
      where: {
        user: { id: userId },
        startTime: Between(startOfDay, endOfDay),
      },
      relations: ['user', 'task', 'task.project'],
      order: {
        startTime: 'ASC'
      }
    });
    await this.populateUsers(worklogs);
    return worklogs;
  }

  async bulkApprove(worklogIds: string[], user: UserEntity) {
    const uniqueIds = Array.from(new Set((worklogIds || []).map((id) => String(id)).filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new BadRequestException('No worklog IDs were provided');
    }

    const results = [];
    for (const id of uniqueIds) {
      results.push(await this.update(id, { status: 'approved' } as UpdateWorklogDto, user));
    }

    return results;
  }

  async bulkReject(worklogIds: string[], rejectedRemark: string | undefined, user: UserEntity) {
    const uniqueIds = Array.from(new Set((worklogIds || []).map((id) => String(id)).filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new BadRequestException('No worklog IDs were provided');
    }

    const results = [];
    for (const id of uniqueIds) {
      results.push(await this.update(id, { status: 'rejected', rejectedRemark: rejectedRemark || '' } as UpdateWorklogDto, user));
    }

    return results;
  }

  async findProjectWorklogs(projectId: string) {
    return this.findAllWorklog(undefined, undefined, undefined, projectId);
  }

  async findAllUsersByDate(date: string) {
    const startOfDay = moment(date).startOf('day').toDate();
    const endOfDay = moment(date).endOf('day').toDate();
    const worklogs = await this.worklogRepository.find({
      where: {
        startTime: Between(startOfDay, endOfDay),
      },
      relations: ['user', 'task', 'task.project'],
      order: {
        startTime: 'ASC'
      }
    });
    await this.populateUsers(worklogs);
    return worklogs;
  }

  async findWorklogsByDateRange(startDate: string, endDate: string, userId?: string) {
    const startOfRange = moment(startDate).startOf('day').toDate();
    const endOfRange = moment(endDate).endOf('day').toDate();
    const whereCondition: any = {
      startTime: Between(startOfRange, endOfRange)
    };
    if (userId) {
      whereCondition.user = { id: userId };
    }
    const worklogs = await this.worklogRepository.find({
      relations: ['user', 'task', 'task.project', 'project'],
      where: whereCondition,
      order: {
        startTime: 'ASC'
      }
    });
    await this.populateUsers(worklogs);
    return worklogs;
  }
  
  async findAllWorklog(status?: string, date?: string, userId?: string, projectId?: string, startDate?: string, endDate?: string, workingYearId?: string) {
    const whereCondition: any = {};
    if (status) {
      whereCondition.status = status;
    }
    if (userId) {
      whereCondition.user = { id: userId };
    }
    if (projectId) {
      whereCondition.project = { id: projectId };
    } else if (workingYearId && workingYearId !== 'all') {
      whereCondition.project = { workingYearId };
    }
    if (startDate && endDate) {
      const startOfRange = moment(startDate).startOf('day').toDate();
      const endOfRange = moment(endDate).endOf('day').toDate();
      whereCondition.startTime = Between(startOfRange, endOfRange);
    } else if (date) {
      const startOfDay = moment(date).startOf('day').toDate();
      const endOfDay = moment(date).endOf('day').toDate();
      whereCondition.startTime = Between(startOfDay, endOfDay);
    }
    const worklogs = await this.worklogRepository.find({
      relations: ['user', 'task', 'task.project', 'project'],
      where: whereCondition,
      order: {
        createdAt: 'DESC'
      },
      take: (!startDate && !endDate && !date && !userId && !projectId) ? 1000 : undefined
    });
    await this.populateUsers(worklogs);
    return worklogs;
  }

  async remove(id: string) {
    return this.worklogRepository.delete(id);
  }

  private async populateUsers(worklogs: Worklog[]) {
    if (!worklogs || worklogs.length === 0) return;

    const uniqueIds = new Set<string>();
    worklogs.forEach(w => {
      if (w.approvedBy) uniqueIds.add(w.approvedBy);
      if (w.requestTo) uniqueIds.add(w.requestTo);
      if (w.rejectBy) uniqueIds.add(w.rejectBy);
    });

    if (uniqueIds.size > 0) {
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const validUuids = Array.from(uniqueIds).filter(id => uuidRegex.test(id));
      const nonUuids = Array.from(uniqueIds).filter(id => !uuidRegex.test(id));
      const whereConds: any[] = [];
      if (validUuids.length > 0) whereConds.push({ id: In(validUuids) });
      if (nonUuids.length > 0) {
        whereConds.push({ username: In(nonUuids) });
        whereConds.push({ name: In(nonUuids) });
      }
      const users = whereConds.length > 0 ? await this.userRepository.find({ where: whereConds }) : [];
      if (false) await this.userRepository.find({
        where: { id: In(Array.from(uniqueIds)) }
      });
      const userMap = new Map();
      users.forEach(u => {
        if (u.id) userMap.set(u.id, u);
        if (u.username) userMap.set(u.username, u);
        if (u.name) userMap.set(u.name, u);
      });
      
      worklogs.forEach(w => {
        if (w.approvedBy) (w as any).approvedByUser = userMap.get(w.approvedBy);
        if (w.requestTo) (w as any).requestToUser = userMap.get(w.requestTo);
        if (w.rejectBy) (w as any).rejectByUser = userMap.get(w.rejectBy);
      });
    }
  }

  async getAggregatedMinutesForPeriod(startDate: Date, endDate: Date): Promise<Array<{ userId: string; date: string; minutes: number }>> {
    return this.worklogRepository
      .createQueryBuilder('w')
      .select('w.userId', 'userId')
      .addSelect("to_char(w.startTime, 'YYYY-MM-DD')", 'date')
      .addSelect('SUM(EXTRACT(EPOCH FROM (w.endTime - w.startTime)) / 60)::int', 'minutes')
      .where('w.startTime BETWEEN :startDate AND :endDate', { startDate, endDate })
      .andWhere('w.startTime IS NOT NULL AND w.endTime IS NOT NULL')
      .groupBy('w.userId')
      .addGroupBy("to_char(w.startTime, 'YYYY-MM-DD')")
      .getRawMany();
  }
}