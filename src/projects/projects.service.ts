import { Injectable, OnModuleInit } from '@nestjs/common';
import { EffectivePermissionService } from 'src/permission/services/effective-permission.service';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WorkingYear } from 'src/working-year/entities/working-year.entity';
import { InjectRepository } from '@nestjs/typeorm';
import * as dotenv from 'dotenv';
import { UserEntity } from 'src/auth/entity/user.entity';
import { Billing } from 'src/billing/entities/billing.entity';
import { Customer } from 'src/customers/entities/customer.entity';
import { NatureOfWork } from 'src/nature-of-work/entities/nature-of-work.entity';
import { NatureOfWorkGroup } from 'src/nature-of-work/entities/nature-of-work-group.entity';
import { NotificationService } from 'src/notification/notification.service';
import { NotificationType } from 'src/notification/enums/notification-type.enum';
import { Repository, IsNull, In } from 'typeorm';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { AddFromTemplatesDto } from './dto/add-from-templates.dto';
import { CompleteProjectDto } from './dto/complete-project.dto';
import { Project } from './entities/project.entity';
import { ProjectTimelineService } from './project-timeline.service';
import { ProjectDateFormatter } from './utils/date-formatter.util';
import { TaskSuperProject } from 'src/task-super/entities/task-super-project.entity';
import { TaskGroupProject } from 'src/task-groups/entities/task-group-project.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { TaskSuper } from 'src/task-super/entities/task-super.entity';
import { TaskGroup } from 'src/task-groups/entities/task-group.entity';
import { TaskTemplate } from 'src/task-template/entities/task-template.entity';
import { ProjectUserAssignment } from './entities/project-user-assignment.entity';
import { AssignUserToProjectDto } from './dto/assign-user-to-project.dto';
import { ReleaseUserFromProjectDto } from './dto/release-user-from-project.dto';
import { UpdateUserAssignmentDto } from './dto/update-user-assignment.dto';
import { Worklog } from 'src/worklog/entities/worklog.entity';
dotenv.config();
import * as ExcelJS from 'exceljs';
import { CalendarUtil } from 'src/calendar/calendar.util';

@Injectable()
export class ProjectsService implements OnModuleInit {
  constructor(
    @InjectRepository(Project) private projectRepository: Repository<Project>,
    @InjectRepository(WorkingYear) private workingYearRepository: Repository<WorkingYear>,
    @InjectRepository(Customer)
    private customerRepository: Repository<Customer>,
    @InjectRepository(UserEntity)
    private userRepository: Repository<UserEntity>,
    @InjectRepository(Billing)
    private billingRepository: Repository<Billing>,
    @InjectRepository(NatureOfWork)
    private natureOfWorkRepository: Repository<NatureOfWork>,
    @InjectRepository(NatureOfWorkGroup)
    private natureOfWorkGroupRepository: Repository<NatureOfWorkGroup>,
    @InjectRepository(TaskSuperProject)
    private taskSuperProjectRepository: Repository<TaskSuperProject>,
    @InjectRepository(TaskGroupProject)
    private taskGroupProjectRepository: Repository<TaskGroupProject>,
    @InjectRepository(Task)
    private taskRepository: Repository<Task>,
    @InjectRepository(TaskSuper)
    private taskSuperRepository: Repository<TaskSuper>,
    @InjectRepository(TaskGroup)
    private taskGroupRepository: Repository<TaskGroup>,
    @InjectRepository(TaskTemplate)
    private taskTemplateRepository: Repository<TaskTemplate>,
    @InjectRepository(ProjectUserAssignment)
    private assignmentRepository: Repository<ProjectUserAssignment>,
    @InjectRepository(Worklog)
    private worklogRepository: Repository<Worklog>,
    private readonly notificationService: NotificationService,
    private readonly projectTimelineService: ProjectTimelineService
  ) {}

  async onModuleInit() {
    this.backfillMissingCreators().catch((err) => {
      console.error('Failed to backfill missing project creators:', err);
    });
  }

  async backfillMissingCreators() {
    try {
      await this.projectRepository.query(`
        WITH first_timeline AS (
          SELECT DISTINCT ON (pt."projectId")
            pt."projectId",
            pt."userId"
          FROM project_timeline pt
          WHERE (pt.action = 'project_created' OR pt.details ILIKE '%initialized%' OR pt.details ILIKE 'Project created%')
            AND pt."userId" IS NOT NULL
          ORDER BY pt."projectId", pt."createdAt" ASC
        )
        UPDATE project p
        SET "createdBy" = COALESCE(ft."userId"::text, p."projectLeadId"::text, p."projectManagerId"::text)
        FROM first_timeline ft
        WHERE p.id = ft."projectId"
          AND (p."createdBy" IS NULL OR p."createdBy" = '');
      `);

      await this.projectRepository.query(`
        UPDATE project
        SET "createdBy" = COALESCE("projectLeadId"::text, "projectManagerId"::text)
        WHERE ("createdBy" IS NULL OR "createdBy" = '');
      `);

      await this.projectRepository.query(`
        WITH latest_timeline AS (
          SELECT DISTINCT ON (pt."projectId")
            pt."projectId",
            pt."userId"
          FROM project_timeline pt
          WHERE pt."userId" IS NOT NULL
          ORDER BY pt."projectId", pt."createdAt" DESC
        )
        UPDATE project p
        SET "updatedBy" = COALESCE(lt."userId"::text, p."createdBy")
        FROM latest_timeline lt
        WHERE p.id = lt."projectId"
          AND (p."updatedBy" IS NULL OR p."updatedBy" = '');
      `);

      await this.projectRepository.query(`
        UPDATE project
        SET "updatedBy" = "createdBy"
        WHERE ("updatedBy" IS NULL OR "updatedBy" = '');
      `);
    } catch (e) {
      console.error('Error during backfillMissingCreators:', e);
    }
  }

  async create(createProjectDto: CreateProjectDto, currentUser?: UserEntity) {
    const {
      users: userIds,
      projectLead,
      projectManager,
      customer,
      client, // Add client property
      billing,
      natureOfWork: natureOfWorkId,
      natureOfWorkGroup: natureOfWorkGroupId,
      name,
      workingYearId,
      ...projectData
    } = createProjectDto;

    // Check for duplicate project name
    const existingProject = await this.projectRepository.findOne({ where: { name } });
    if (existingProject) {
      // Use BadRequestException so frontend gets a 400 error and message
      // Import BadRequestException from @nestjs/common
      // If not imported, add: import { BadRequestException } from '@nestjs/common';
      throw new BadRequestException('A project with this name already exists. Please choose a different name.');
    }

    // Fetch the user entities using the user IDs
    const users = await this.userRepository.findByIds(userIds || []);
    const lead = projectLead ? await this.userRepository.findOne({ where: { id: projectLead } }) : null;
    let manager = null;
    if (projectManager) {
      manager = await this.userRepository.findOne({ where: { id: projectManager } });
      if (!manager) {
        throw new BadRequestException('Assigned projectManager user was not found');
      }
    }
    // Use either customer or client property (frontend sends client, backend uses customer)
    const customerId = customer || client;
    const clientEntity = customerId ? await this.customerRepository.findOne({ where: { id: customerId } }) : null;
    if (clientEntity && clientEntity.status === 'suspended') {
      throw new Error('Cannot create project for suspended client');
    }
    const billingEntity = billing ? await this.billingRepository.findOne({ where: { id: billing } }) : null;
    const natureOfWorkEntity = await this.natureOfWorkRepository.findOne({ where: { id: natureOfWorkId } });

    if (!natureOfWorkEntity) {
      throw new Error(`Nature of work with ID ${natureOfWorkId} not found`);
    }

    // Create a new project and assign the fetched users
    // Handle NatureOfWorkGroup if provided
    let natureOfWorkGroupEntity = null;
    if (natureOfWorkGroupId) {
      natureOfWorkGroupEntity = await this.natureOfWorkGroupRepository.findOne({ where: { id: natureOfWorkGroupId } });
    } else if (natureOfWorkEntity && natureOfWorkEntity.groupId) {
      // Auto-set group from nature of work if it has one
      natureOfWorkGroupEntity = await this.natureOfWorkGroupRepository.findOne({ where: { id: natureOfWorkEntity.groupId } });
    }

    let workingYearEntity: WorkingYear = null;
    if (workingYearId) {
      workingYearEntity = await this.workingYearRepository.findOne({ where: { id: workingYearId } });
    }
    if (!workingYearEntity) {
      const checkDate = projectData.startingDate ? new Date(projectData.startingDate) : new Date();
      const allWYs = await this.workingYearRepository.find();
      workingYearEntity = allWYs.find((wy) => {
        const s = new Date(wy.startDateAD);
        const e = new Date(wy.endDateAD);
        return checkDate >= s && checkDate <= e;
      }) || null;
    }
    if (!workingYearEntity) {
      workingYearEntity = await this.workingYearRepository.findOne({ where: { isCurrent: true } });
    }
    if (!workingYearEntity && projectData.fiscalYear) {
      workingYearEntity = await this.workingYearRepository.findOne({ where: { nepaliStartYear: projectData.fiscalYear } });
    }
    if (!workingYearEntity) {
      workingYearEntity = (await this.workingYearRepository.find({ order: { startDateAD: 'DESC' }, take: 1 }))[0] || null;
    }

    const effectiveCreatorId = currentUser?.id || lead?.id || manager?.id || null;

    // Create a new project and assign the fetched users
    const project = this.projectRepository.create({
      ...projectData,
      status: projectData.status || 'active',
      name,
      users, // Assign the user entities here
      projectLead: lead,
      projectManager: manager,
      customer: clientEntity,
      billing: billingEntity,
      natureOfWork: natureOfWorkEntity,
      natureOfWorkGroup: natureOfWorkGroupEntity,
      workingYear: workingYearEntity,
      workingYearId: workingYearEntity?.id || null,
      fiscalYear: projectData.fiscalYear || workingYearEntity?.nepaliStartYear || 2081,
      createdBy: effectiveCreatorId,
      updatedBy: effectiveCreatorId
    });

    const savedProject = await this.projectRepository.save(project);

    // Auto-create inactive assignments for all project members
    if (userIds && userIds.length > 0) {
      for (const userId of userIds) {
        const assignment = this.assignmentRepository.create({
          userId,
          projectId: savedProject.id,
          isActive: false, // Members are added as inactive by default
          assignedDate: new Date(),
          notes: 'Auto-assigned as project member'
        });
        await this.assignmentRepository.save(assignment);
      }
    }

    const recipientSet = new Set<string>();
    if (currentUser?.id) recipientSet.add(String(currentUser.id));
    if (userIds && Array.isArray(userIds)) {
      userIds.forEach((uid: any) => {
        if (uid) recipientSet.add(String(uid));
      });
    }
    if (projectLead) recipientSet.add(String(projectLead));
    if (projectManager) recipientSet.add(String(projectManager));

    const recipientList = Array.from(recipientSet);
    if (recipientList.length > 0) {
      await this.notificationService.create({
        message: `Project ${savedProject.name} created`,
        users: recipientList,
        link: `/projects/${savedProject.id}`,
        metadata: { module: 'project', projectId: savedProject.id },
        type: NotificationType.PROJECT
      });
    }
    // Log project creation in timeline
    const userNames = users ? users.map(u => u.name).filter(Boolean) : [];
    const memberSummary = userNames.length > 0 ? userNames.join(', ') : `${userIds?.length || 0} team members`;
    await this.projectTimelineService.log({
      projectId: savedProject.id,
      userId: currentUser?.id || lead?.id || manager?.id,
      action: 'project_created',
      details: `Project initialized with ${memberSummary}`
    });
    // Save the project with associated users
    return savedProject;
  }

  async findAll(
    status: 'active' | 'suspended' | 'archived' | 'signed_off' | 'completed' | 'all' | undefined,
    user: UserEntity,
    fields?: string,
    workingYearId?: string,
    tab?: string
  ) {
    let projects = null;

    const requestedFields = fields ? fields.split(',') : [];
    const includeTasks = requestedFields.length === 0 || requestedFields.includes('completion') || requestedFields.includes('tasks');

    const baseRelations = ['projectLead', 'customer', 'billing', 'projectManager', 'natureOfWork', 'natureOfWorkGroup', 'workingYear', 'completedInWorkingYear'];


    let targetWY: WorkingYear = null;
    if (workingYearId && workingYearId !== 'all') {
      targetWY = await this.workingYearRepository.findOne({ where: { id: workingYearId } });
    }
    const shouldIncludeUsers = requestedFields.length === 0 || requestedFields.includes('users');
    const superuserRelations = shouldIncludeUsers ? [...baseRelations, 'users', 'users.role'] : baseRelations;

    const isStatusActive = status === 'active';
    const projectOrder: any = isStatusActive ? { createdAt: 'DESC' } : { updatedAt: 'DESC' };

    if (user.role.name === 'superuser') {
      const whereCondition = (!status || status === 'all') ? {} : { status: status };
      projects = await this.projectRepository.find({
        where: whereCondition,
        relations: superuserRelations,
        order: projectOrder
      });
    } else {
      const userRelations = ['projects', ...baseRelations.map(r => `projects.${r}`), 'projects.users', 'projects.users.role'];
      const users = await this.userRepository.findOne({
        relations: userRelations,
        where: {
          id: user.id
        }
      });
      projects = (!status || status === 'all') 
        ? (users?.projects || [])
        : (users?.projects || []).filter(project => project.status === status);
      // Active projects sort by creation date (newest first); other statuses sort by updated date (status changed)
      projects = (projects || []).sort((a, b) => {
        if (isStatusActive) {
          const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return bTime - aTime;
        } else {
          const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : (a.createdAt ? new Date(a.createdAt).getTime() : 0);
          const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : (b.createdAt ? new Date(b.createdAt).getTime() : 0);
          return bTime - aTime;
        }
      });
    }

    // Apply Fiscal Year & Tab-based segmentation
    if (targetWY) {
      const targetStart = new Date(targetWY.startDateAD).getTime();
      const targetEnd = new Date(targetWY.endDateAD).getTime();

      projects = (projects || []).filter((p: Project) => {
        if (tab === 'open') {
          const isOpen = p.status === 'active' && !p.firstWorklogAt;
          if (!isOpen) return false;
          const isThisFY = p.workingYearId === targetWY.id;
          const isCarriedOver = p.workingYear && new Date(p.workingYear.startDateAD).getTime() < targetStart;
          return isThisFY || isCarriedOver;
        }

        if (tab === 'active') {
          const isActiveWithWorklog = p.status === 'active' && Boolean(p.firstWorklogAt);
          if (!isActiveWithWorklog) return false;
          const isThisFY = p.workingYearId === targetWY.id;
          const isCarriedOver = p.workingYear && new Date(p.workingYear.startDateAD).getTime() < targetStart;
          return isThisFY || isCarriedOver;
        }

        if (status === 'completed' || tab === 'completed') {
          if (p.status !== 'completed') return false;
          if (p.completedInWorkingYearId === targetWY.id) return true;
          if (p.completedAt) {
            const compTime = new Date(p.completedAt).getTime();
            if (compTime >= targetStart && compTime <= targetEnd) return true;
          }
          if (!p.completedInWorkingYearId && !p.completedAt && p.workingYearId === targetWY.id) return true;
          return false;
        }

        if (status === 'active') {
          const isThisFY = p.workingYearId === targetWY.id;
          const isCarriedOver = p.workingYear && new Date(p.workingYear.startDateAD).getTime() < targetStart;
          return isThisFY || isCarriedOver;
        }

        if (status === 'all' || !status) {
          const isThisFY = p.workingYearId === targetWY.id;
          const isCarriedOverActive =
            p.status === 'active' &&
            p.workingYear &&
            new Date(p.workingYear.startDateAD).getTime() < targetStart;
          const isCompletedInThisFY =
            (p.status === 'completed' || p.status === 'signed_off') &&
            (p.completedInWorkingYearId === targetWY.id ||
              (p.completedAt &&
                new Date(p.completedAt).getTime() >= targetStart &&
                new Date(p.completedAt).getTime() <= targetEnd));

          return isThisFY || isCarriedOverActive || isCompletedInThisFY;
        }

        if (p.workingYearId) {
          return p.workingYearId === targetWY.id;
        }
        return true;
      });
    } else if (tab === 'open') {
      projects = (projects || []).filter((p: Project) => p.status === 'active' && !p.firstWorklogAt);
    } else if (tab === 'active') {
      projects = (projects || []).filter((p: Project) => p.status === 'active' && Boolean(p.firstWorklogAt));
    }

    // Fast 3ms SQL aggregation query for project task completion stats (avoids heavy tasks relation)
    const taskStatsMap = new Map<string, { total: number; completed: number }>();
    try {
      const rawStats = await this.taskRepository.createQueryBuilder('task')
        .innerJoin('task.project', 'project')
        .select('project.id', 'projectId')
        .addSelect('COUNT(task.id)', 'total')
        .addSelect("SUM(CASE WHEN task.status = 'done' THEN 1 ELSE 0 END)", 'completed')
        .where('task.parentTaskId IS NULL')
        .groupBy('project.id')
        .getRawMany();

      rawStats.forEach((row) => {
        const pId = row.projectId || row.project_id;
        if (pId !== undefined && pId !== null) {
          taskStatsMap.set(String(pId), {
            total: Number(row.total || 0),
            completed: Number(row.completed || 0),
          });
        }
      });
    } catch (e) {
      console.error('Failed to compute task completion stats:', e);
    }

    const activeUsersMap = new Map<string, any[]>();
    const currentProjectIds = (projects || []).map(p => p.id).filter(Boolean);
    if (currentProjectIds.length > 0) {
      try {
        const activeAssignments = await this.assignmentRepository.find({
          where: { isActive: true, projectId: In(currentProjectIds) },
          relations: ['user', 'user.role'],
        });
        activeAssignments.forEach((assign) => {
          if (assign.projectId && assign.user) {
            const pKey = String(assign.projectId);
            const list = activeUsersMap.get(pKey) || [];
            if (!list.some(u => String(u.id) === String(assign.user.id))) {
              list.push(assign.user);
            }
            activeUsersMap.set(pKey, list);
          }
        });
      } catch (e) {
        console.error('Failed to fetch active assignments:', e);
      }
    }

    // Batch resolve creators
    const creatorIds = Array.from(
      new Set(
        projects
          .map((p) => p.createdBy)
          .filter((id): id is string => Boolean(id))
      )
    );
    let creatorMap = new Map<string, any>();
    if (creatorIds.length > 0) {
      try {
        const creators = await this.userRepository.find({
          where: { id: In(creatorIds) },
          select: ['id', 'name', 'email', 'avatar']
        });
        creatorMap = new Map(creators.map((c) => [c.id, c]));
      } catch (e) {
        console.error('Failed to batch resolve creators for projects:', e);
      }
    }

    // Add Nepali date formatting, task completion stats, active users, day counter, and FY flags
    return projects.map((project) => {
      const formatted = ProjectDateFormatter.addNepaliDates(project);
      const pIdStr = String(project.id);
      (formatted as any).taskCompletionStats = taskStatsMap.get(pIdStr) || { total: 0, completed: 0 };
      (formatted as any).activeUsers = activeUsersMap.get(pIdStr) || [];
      (formatted as any).creator = project.createdBy ? (creatorMap.get(project.createdBy) || null) : null;

      // Day counter & Fiscal Year flags
      const firstWorklogTime = project.firstWorklogAt ? new Date(project.firstWorklogAt).getTime() : null;
      let dayCounter: number | null = null;
      if (firstWorklogTime) {
        if (project.status === 'completed' || project.status === 'signed_off') {
          // Completed project: calculate how much that project ran for (start to completion)
          const endTime = project.completedAt
            ? new Date(project.completedAt).getTime()
            : (project.updatedAt ? new Date(project.updatedAt).getTime() : Date.now());
          const diffMs = Math.max(0, endTime - firstWorklogTime);
          dayCounter = Math.max(1, Math.round(diffMs / 86400000));
        } else {
          // Active project: days elapsed since first worklog until today
          const diffMs = Math.max(0, Date.now() - firstWorklogTime);
          dayCounter = Math.floor(diffMs / 86400000);
        }
      } else if ((project.status === 'completed' || project.status === 'signed_off') && (project.startingDate || project.createdAt)) {
        // Fallback for completed projects where no worklog was logged: span between start and completion
        const startTime = project.startingDate
          ? new Date(project.startingDate).getTime()
          : new Date(project.createdAt).getTime();
        const endTime = project.completedAt
          ? new Date(project.completedAt).getTime()
          : (project.updatedAt ? new Date(project.updatedAt).getTime() : Date.now());
        const diffMs = Math.max(0, endTime - startTime);
        dayCounter = Math.max(1, Math.round(diffMs / 86400000));
      }
      (formatted as any).dayCounter = dayCounter;

      const isCarriedOver = Boolean(
        targetWY &&
        project.workingYear &&
        new Date(project.workingYear.startDateAD).getTime() < new Date(targetWY.startDateAD).getTime() &&
        project.status === 'active'
      );
      (formatted as any).isCarriedOver = isCarriedOver;
      (formatted as any).isOpen = project.status === 'active' && !project.firstWorklogAt;
      (formatted as any).isWorklogStarted = Boolean(project.firstWorklogAt);

      return formatted;
    });
  }

  async findOne(id: string) {
    const project = await this.projectRepository.findOne({
      where: { id },
      relations: [
        'users',
        'users.role', 
        'tasks', 
        'projectLead', 
        'projectManager', 
        'tasks.assignees', 
        'tasks.groupProject',
        'tasks.groupProject.taskSuper',
        'tasks.subTasks',
        'tasks.subTasks.assignees',
        'tasks.subTasks.groupProject', 
        'tasks.parentTask',
        'tasks.parentTask.assignees',
        'tasks.parentTask.groupProject',
        'billing', 
        'customer', 
        'natureOfWork',
        'natureOfWorkGroup',
        'workingYear',
        'completedInWorkingYear'
      ]
    });
    
    const formatted = ProjectDateFormatter.addNepaliDates(project);
    try {
      const activeAssignments = await this.assignmentRepository.find({
        where: { projectId: id, isActive: true },
        relations: ['user', 'user.role'],
      });
      (formatted as any).activeUsers = activeAssignments.map((a) => a.user).filter(Boolean);
    } catch (e) {
      (formatted as any).activeUsers = [];
    }

    if (project) {
      const firstWorklogTime = project.firstWorklogAt ? new Date(project.firstWorklogAt).getTime() : null;
      let dayCounter: number | null = null;
      if (firstWorklogTime) {
        if (project.status === 'completed' || project.status === 'signed_off') {
          const endTime = project.completedAt
            ? new Date(project.completedAt).getTime()
            : (project.updatedAt ? new Date(project.updatedAt).getTime() : Date.now());
          const diffMs = Math.max(0, endTime - firstWorklogTime);
          dayCounter = Math.max(1, Math.round(diffMs / 86400000));
        } else {
          const diffMs = Math.max(0, Date.now() - firstWorklogTime);
          dayCounter = Math.floor(diffMs / 86400000);
        }
      } else if ((project.status === 'completed' || project.status === 'signed_off') && (project.startingDate || project.createdAt)) {
        const startTime = project.startingDate
          ? new Date(project.startingDate).getTime()
          : new Date(project.createdAt).getTime();
        const endTime = project.completedAt
          ? new Date(project.completedAt).getTime()
          : (project.updatedAt ? new Date(project.updatedAt).getTime() : Date.now());
        const diffMs = Math.max(0, endTime - startTime);
        dayCounter = Math.max(1, Math.round(diffMs / 86400000));
      }
      (formatted as any).dayCounter = dayCounter;
      (formatted as any).isOpen = project.status === 'active' && !project.firstWorklogAt;
      (formatted as any).isWorklogStarted = Boolean(project.firstWorklogAt);

      if (project.createdBy) {
        try {
          const creator = await this.userRepository.findOne({
            where: { id: project.createdBy },
            select: ['id', 'name', 'email', 'avatar']
          });
          (formatted as any).creator = creator || null;
        } catch (e) {
          (formatted as any).creator = null;
        }
      } else {
        try {
          const creationTimeline = await this.projectTimelineService.getCreationEvent(id);
          if (creationTimeline?.user) {
            (formatted as any).creator = {
              id: creationTimeline.user.id,
              name: creationTimeline.user.name,
              email: creationTimeline.user.email,
              avatar: creationTimeline.user.avatar
            };
            await this.projectRepository.update(id, { createdBy: creationTimeline.user.id });
          } else {
            (formatted as any).creator = null;
          }
        } catch (e) {
          (formatted as any).creator = null;
        }
      }

      if (project.updatedBy) {
        try {
          const updater = await this.userRepository.findOne({
            where: { id: project.updatedBy },
            select: ['id', 'name', 'email', 'avatar']
          });
          (formatted as any).updater = updater || null;
        } catch (e) {
          (formatted as any).updater = null;
        }
      } else {
        (formatted as any).updater = (formatted as any).creator || null;
      }
    }

    return formatted;
  }

  async update(id: string, updateProjectDto: UpdateProjectDto, currentUser?: UserEntity) {
    // Find the project by its ID
    const project = await this.projectRepository.findOne({
      where: { id },
      relations: ['users']
    });

    // If the project is not found, you can throw an error or handle it accordingly
    if (!project) {
      throw new Error(`Project with ID ${id} not found`);
    }

    if (currentUser) {
      const effectiveAttributes =
        await EffectivePermissionService.loadEffectiveAttributesForUser(
          this.projectRepository.manager,
          currentUser
        );
      EffectivePermissionService.assertCanEditRecord({
        user: currentUser,
        moduleKey: 'projects',
        record: project as any,
        payload: updateProjectDto as any,
        effectiveAttributes
      });
    }

    // If the project is inactive and is not being changed to active, restrict updates
    let effectiveUpdateDto = updateProjectDto;
    if (project.status !== 'active' && updateProjectDto.status !== 'active') {
      const { status, isPaymentDone, isPaymentTemporarilyEnabled } = updateProjectDto;
      effectiveUpdateDto = {};
      if (status !== undefined) effectiveUpdateDto.status = status;
      if (isPaymentDone !== undefined) effectiveUpdateDto.isPaymentDone = isPaymentDone;
      if (isPaymentTemporarilyEnabled !== undefined) effectiveUpdateDto.isPaymentTemporarilyEnabled = isPaymentTemporarilyEnabled;
    }

    // Restructure updateProjectDto to extract properties we need to handle specially
    const {
      users,
      projectLead,
      projectManager,
      customer,
      client, // Add client property
      billing,
      natureOfWork,
      natureOfWorkGroup,
      workingYearId,
      ...otherUpdates
    } = effectiveUpdateDto as UpdateProjectDto;

    // Capture previous status BEFORE mutating project with otherUpdates
    const previousStatus = project.status;

    // Update project properties with the new values for simple fields
    Object.assign(project, otherUpdates);

    // If status is transitioning to completed, stamp completedAt and completedInWorkingYear
    if (effectiveUpdateDto.status === 'completed' && previousStatus !== 'completed') {
      project.completedAt = new Date();
      const today = new Date();
      const allWY = await this.workingYearRepository.find();
      const compWY = allWY.find(wy => today >= new Date(wy.startDateAD) && today <= new Date(wy.endDateAD))
        || (await this.workingYearRepository.findOne({ where: { isCurrent: true } }));
      if (compWY) {
        project.completedInWorkingYear = compWY;
        project.completedInWorkingYearId = compWY.id;
      }
    } else if (effectiveUpdateDto.status && effectiveUpdateDto.status !== 'completed' && previousStatus === 'completed') {
      project.completedAt = null;
      project.completedInWorkingYear = null;
      project.completedInWorkingYearId = null;
    }

    // Superuser-only workingYear editing
    if (workingYearId !== undefined) {
      const isSuperUser = (currentUser?.role?.name || '').toLowerCase() === 'superuser';
      if (!isSuperUser) {
        throw new ForbiddenException('Only superusers can change the working year of a project');
      }
      if (workingYearId) {
        const wy = await this.workingYearRepository.findOne({ where: { id: workingYearId } });
        if (!wy) {
          throw new BadRequestException(`Working year with ID ${workingYearId} not found`);
        }
        project.workingYear = wy;
        project.workingYearId = wy.id;
        project.fiscalYear = wy.nepaliStartYear;
      } else {
        project.workingYear = null;
        project.workingYearId = null;
      }
    }

    // If there are user updates, handle them
    if (users) {
      const userEntities = await this.userRepository.findByIds(users);
      const previousUsers = project.users || [];
      project.users = userEntities; // Update users if provided
      
      // Sync with ProjectUserAssignment: Add new users as inactive assignments
      const previousUserIds = previousUsers.map(u => u.id);
      const newUserIds = userEntities.map(u => u.id);
      
      // Find newly added users
      const addedUserIds = newUserIds.filter(uid => !previousUserIds.includes(uid));
      
      // Create inactive assignments for newly added users
      for (const userId of addedUserIds) {
        // Check if assignment already exists
        const existingAssignment = await this.assignmentRepository.findOne({
          where: { userId, projectId: id }
        });
        
        if (!existingAssignment) {
          // Create new inactive assignment
          const assignment = this.assignmentRepository.create({
            userId,
            projectId: id,
            isActive: false, // Members are added as inactive by default
            assignedDate: new Date(),
            notes: 'Auto-assigned as project member'
          });
          await this.assignmentRepository.save(assignment);
        }
      }
      
      // Find removed users and mark their assignments as released
      const removedUserIds = previousUserIds.filter(uid => !newUserIds.includes(uid));
      for (const userId of removedUserIds) {
        const assignment = await this.assignmentRepository.findOne({
          where: { userId, projectId: id, releaseDate: IsNull() }
        });
        
        if (assignment) {
          assignment.releaseDate = new Date();
          assignment.isActive = false;
          await this.assignmentRepository.save(assignment);
        }
      }
    }
    
    if (projectLead) {
      const lead = await this.userRepository.findOne({ where: { id: projectLead } });
      project.projectLead = lead || null;
    }
    
    if (projectManager) {
      const manager = await this.userRepository.findOne({ where: { id: projectManager } });
      if (!manager) {
        throw new BadRequestException('Assigned projectManager user was not found');
      }
      project.projectManager = manager;
    }
    
    // Use either customer or client property (frontend sends client, backend uses customer)
    const customerId = customer || client;
    if (customerId) {
      const clientEntity = await this.customerRepository.findOne({ where: { id: customerId } });
      project.customer = clientEntity || null;
    }
    
    if (billing) {
      const billingEntity = await this.billingRepository.findOne({ where: { id: billing } });
      project.billing = billingEntity || null;
    }
    
    if (natureOfWork) {
      const natureOfWorkEntity = await this.natureOfWorkRepository.findOne({ where: { id: natureOfWork } });
      if (!natureOfWorkEntity) {
        throw new Error(`Nature of work with ID ${natureOfWork} not found`);
      }
      project.natureOfWork = natureOfWorkEntity;

      // If explicit group is not provided during update, inherit from selected nature of work.
      if (natureOfWorkGroup === undefined) {
        if (natureOfWorkEntity.groupId) {
          const inheritedGroup = await this.natureOfWorkGroupRepository.findOne({ where: { id: natureOfWorkEntity.groupId } });
          project.natureOfWorkGroup = inheritedGroup || null;
          project.natureOfWorkGroupId = inheritedGroup?.id || null;
        } else {
          project.natureOfWorkGroup = null;
          project.natureOfWorkGroupId = null;
        }
      }
    }

    if (natureOfWorkGroup !== undefined) {
      if (!natureOfWorkGroup) {
        project.natureOfWorkGroup = null;
        project.natureOfWorkGroupId = undefined as any;
      } else {
        const natureOfWorkGroupEntity = await this.natureOfWorkGroupRepository.findOne({ where: { id: natureOfWorkGroup } });
        if (!natureOfWorkGroupEntity) {
          throw new Error(`Nature of work group with ID ${natureOfWorkGroup} not found`);
        }
        project.natureOfWorkGroup = natureOfWorkGroupEntity;
        project.natureOfWorkGroupId = natureOfWorkGroupEntity.id;
      }
    }

    // Save the updated project back to the repository
    if (currentUser?.id) {
      project.updatedBy = currentUser.id;
    }
    if (!project.createdBy) {
      project.createdBy = currentUser?.id || project.projectLead?.id || project.projectManager?.id || null;
    }
    const updatedProject = await this.projectRepository.save(project);

    // Collect all stakeholder user IDs for the project notification
    const recipientSet = new Set<string>();
    if (currentUser?.id) recipientSet.add(String(currentUser.id));
    if (project.users && Array.isArray(project.users)) {
      project.users.forEach((u: any) => {
        const uId = typeof u === 'string' ? u : u?.id;
        if (uId) recipientSet.add(String(uId));
      });
    }
    if (project.projectLead?.id) recipientSet.add(String(project.projectLead.id));
    if (project.projectManager?.id) recipientSet.add(String(project.projectManager.id));
    if (users && Array.isArray(users)) {
      users.forEach((u: any) => {
        const uId = typeof u === 'string' ? u : u?.id;
        if (uId) recipientSet.add(String(uId));
      });
    }

    try {
      const assignments = await this.assignmentRepository.find({
        where: { projectId: id, isActive: true },
        relations: ['user']
      });
      assignments.forEach((a) => {
        if (a.userId) recipientSet.add(String(a.userId));
        if (a.user?.id) recipientSet.add(String(a.user.id));
      });
    } catch (e) {}

    const recipientUserIds = Array.from(recipientSet);
    if (recipientUserIds.length > 0) {
      await this.notificationService.create({
        message: `Project ${updatedProject.name} updated`,
        users: recipientUserIds,
        link: `/projects/${updatedProject.id}`,
        metadata: { module: 'project', projectId: updatedProject.id },
        type: NotificationType.PROJECT
      });
    }
    
    return ProjectDateFormatter.addNepaliDates(updatedProject);
  }

  async remove(id: string, deleteTasks = false) {
    // Find the project by its ID
    const project = await this.projectRepository.findOne({
      where: { id },
      relations: ['users', 'tasks', 'tasks.assignees', 'tasks.assignees.role']
    });

    // If the project is not found, you can throw an error or handle it accordingly
    if (!project) {
      throw new Error(`Project with ID ${id} not found`);
    }

    const assignedTasks = (project.tasks || []).filter((task) => (task.assignees || []).length > 0);

    if (assignedTasks.length > 0 && !deleteTasks) {
      throw new BadRequestException({
        code: 'PROJECT_HAS_ASSIGNED_TASKS',
        message: 'Project has tasks assigned to users. Confirm task and worklog deletion before deleting the project.',
        tasks: assignedTasks.map((task) => ({
          id: task.id,
          name: task.name,
          status: task.status,
          assignees: task.assignees.map((user) => ({
            id: user.id,
            name: user.name,
            role: user.role?.name
          }))
        }))
      });
    }

    await this.projectRepository.manager.transaction(async (manager) => {
      if ((project.tasks || []).length > 0) {
        const taskIds = project.tasks.map((task) => task.id);
        await manager
          .createQueryBuilder()
          .delete()
          .from(Worklog)
          .where('"taskId" IN (:...taskIds)', { taskIds })
          .execute();
        await manager.remove(Task, project.tasks);
      }

      await manager
        .createQueryBuilder()
        .delete()
        .from(Worklog)
        .where('"projectId" = :id', { id })
        .execute();
      await manager.delete(TaskGroupProject, { projectId: id });
      await manager.delete(TaskSuperProject, { projectId: id });
      await manager.delete(ProjectUserAssignment, { projectId: id });

      // Remove the project atomically
      await manager.remove(Project, project);
    });

    // Optionally, return a success message or the removed project
    return { message: `Project with ID ${id} removed successfully` };
  }
  async findByUserId(id: string) {
    const projects = await this.projectRepository
      .createQueryBuilder('project')
      .innerJoin('project.users', 'filterUser', 'filterUser.id = :id', { id })
      .leftJoinAndSelect('project.users', 'users')
      .leftJoinAndSelect('project.natureOfWork', 'natureOfWork')
      .getMany();
    
    if (!projects || projects.length === 0) {
      return [];
    }
    
    return projects.map(project => ProjectDateFormatter.addNepaliDates(project));
  }

  async addFromTemplates(dto: AddFromTemplatesDto) {
    // Find the project
    const project = await this.projectRepository.findOne({
      where: { id: dto.projectId },
      relations: ['users']
    });

    if (!project) {
      throw new Error(`Project with ID ${dto.projectId} not found`);
    }

    // Process each task super
    const taskSuperProjectMap = new Map<string, TaskSuperProject>();
    for (const taskSuperItem of dto.taskSupers || []) {
      // Find the original task super
      const taskSuper = await this.taskSuperRepository.findOne({
        where: { id: taskSuperItem.id }
      });

      if (!taskSuper) {
        throw new Error(`Task Super with ID ${taskSuperItem.id} not found`);
      }

      // Create task super project
      const taskSuperProject = this.taskSuperProjectRepository.create({
        name: taskSuperItem.name,
        description: taskSuper.description || '',
        rank: taskSuper.rank || 0,
        project,
        projectId: project.id,
        originalTaskSuperId: taskSuperItem.id
      });

      const savedTaskSuperProject = await this.taskSuperProjectRepository.save(taskSuperProject);
      taskSuperProjectMap.set(taskSuperItem.id, savedTaskSuperProject);
    }

    // Process each task group
    const taskGroupProjectMap = new Map<string, TaskGroupProject>();
    for (const taskGroupItem of dto.taskGroups || []) {
      // Find the original task group
      const taskGroup = await this.taskGroupRepository.findOne({
        where: { id: taskGroupItem.id }
      });

      if (!taskGroup) {
        throw new Error(`Task Group with ID ${taskGroupItem.id} not found`);
      }

      // Get parent task super project if exists
      let taskSuperProject = null;
      let taskSuperId = null;
      if (taskGroupItem.taskSuperId && taskSuperProjectMap.has(taskGroupItem.taskSuperId)) {
        taskSuperProject = taskSuperProjectMap.get(taskGroupItem.taskSuperId);
        taskSuperId = taskSuperProject.id;
      }

      // Create task group project
      const taskGroupProject = this.taskGroupProjectRepository.create({
        name: taskGroupItem.name,
        description: taskGroup.description || '',
        rank: taskGroup.rank || 0,
        project,
        projectId: project.id,
        taskSuper: taskSuperProject,
        taskSuperId,
        originalTaskGroupId: taskGroupItem.id
      });

      const savedTaskGroupProject = await this.taskGroupProjectRepository.save(taskGroupProject);
      taskGroupProjectMap.set(taskGroupItem.id, savedTaskGroupProject);
    }

    // Process each task template
    const taskMap = new Map<string, Task>();
    for (const templateItem of dto.taskTemplates || []) {
      // Find the original task template
      const template = await this.taskTemplateRepository.findOne({
        where: { id: templateItem.id },
        relations: ['taskGroup']
      });

      if (!template) {
        throw new Error(`Task Template with ID ${templateItem.id} not found`);
      }

      // Get parent task group project
      let groupProject = null;
      if (templateItem.taskGroupId && taskGroupProjectMap.has(templateItem.taskGroupId)) {
        groupProject = taskGroupProjectMap.get(templateItem.taskGroupId);
      }

      // Create task from template - using the exact name provided from frontend
      const task = this.taskRepository.create({
        name: templateItem.name, // This name already has the suffix applied from frontend
        description: template.description || '',
        budgetedHours: templateItem.budgetedHours,
        project,
        groupProject,
        status: 'open',
        priority: 'medium',
        taskType: template.taskType || 'story',
        rank: template.rank || 0,
        dueDate: project.endingDate
      });

      const savedTask = await this.taskRepository.save(task);
      taskMap.set(templateItem.id, savedTask);
    }

    // Process each subtask
    for (const subtaskItem of dto.subtasks || []) {
      // Find the parent task
      let parentTask = null;
      if (subtaskItem.parentId && taskMap.has(subtaskItem.parentId)) {
        parentTask = taskMap.get(subtaskItem.parentId);
      }

      if (!parentTask) {
        throw new Error(`Parent task for subtask ${subtaskItem.id} not found`);
      }

      // Create subtask - using the exact name provided from frontend
      const subtask = this.taskRepository.create({
        name: subtaskItem.name, // This name already has the suffix applied from frontend
        description: '',
        budgetedHours: subtaskItem.budgetedHours,
        project,
        groupProject: parentTask.groupProject,
        status: 'open',
        priority: 'medium',
        taskType: 'task',
        rank: 0,
        dueDate: project.endingDate,
        parentTask
      });

      await this.taskRepository.save(subtask);
    }

    // Log in timeline
    await this.projectTimelineService.log({
      projectId: project.id,
      action: 'tasks_added_from_templates',
      details: `Tasks added from templates: ${dto.taskTemplates?.length || 0} templates, ${dto.subtasks?.length || 0} subtasks`
    });

    // Return success message
    return {
      message: 'Templates successfully added to project',
      taskSupers: dto.taskSupers?.length || 0,
      taskGroups: dto.taskGroups?.length || 0,
      tasks: dto.taskTemplates?.length || 0,
      subtasks: dto.subtasks?.length || 0
    };
  }

  async completeProject(id: string, user: UserEntity): Promise<Project> {
    // Find project with all necessary relations
    const project = await this.projectRepository.findOne({
      where: { id },
      relations: ['tasks', 'tasks.subTasks', 'projectLead', 'projectManager', 'users']
    });

    if (!project) {
      throw new Error(`Project with ID ${id} not found`);
    }

    // Check if user is authorized (project lead or project manager)
    const isProjectLead = project.projectLead?.id === user.id;
    const isProjectManager = project.projectManager?.id === user.id;
    const isSuperUser = (user.role?.name || '').toLowerCase() === 'superuser';

    if (!isProjectLead && !isProjectManager && !isSuperUser) {
      throw new Error('Only project lead, project manager, or superuser can mark project as completed');
    }

    // Check if all tasks are completed
    const allTasks = project.tasks || [];
    const incompleteTasks = allTasks.filter(task => {
      // Check main task status
      if (task.status !== 'done') {
        return true;
      }
      
      // Check subtasks status
      const hasIncompleteSubtasks = task.subTasks?.some(subtask => subtask.status !== 'done');
      return hasIncompleteSubtasks;
    });

    if (incompleteTasks.length > 0) {
      const incompleteTaskNames = incompleteTasks.map(t => t.name).join(', ');
      throw new Error(
        `Cannot complete project. ${incompleteTasks.length} task(s) are not completed: ${incompleteTaskNames}`
      );
    }

    // Update project status & completion FY
    project.status = 'completed';
    project.completedAt = new Date();
    const today = new Date();
    let currentWY = await this.workingYearRepository.findOne({ where: { isCurrent: true } });
    if (!currentWY) {
      const allWY = await this.workingYearRepository.find({ order: { startDateAD: 'DESC' } });
      currentWY = allWY.find(wy => today >= new Date(wy.startDateAD) && today <= new Date(wy.endDateAD)) || allWY[0];
    }
    if (currentWY) {
      project.completedInWorkingYear = currentWY;
      project.completedInWorkingYearId = currentWY.id;
    }
    if (user?.id) {
      project.updatedBy = user.id;
    }
    if (!project.createdBy && user?.id) {
      project.createdBy = user.id;
    }
    const updatedProject = await this.projectRepository.save(project);

    // Log in timeline
    await this.projectTimelineService.log({
      projectId: project.id,
      userId: user.id,
      action: 'project_completed',
      details: `Project marked as completed by ${user.name}`
    });

    // Send notifications to all project stakeholders
    const completeRecipientSet = new Set<string>();
    if (user?.id) completeRecipientSet.add(String(user.id));
    if (project.users && Array.isArray(project.users)) {
      project.users.forEach((u: any) => {
        const uId = typeof u === 'string' ? u : u?.id;
        if (uId) completeRecipientSet.add(String(uId));
      });
    }
    if (project.projectLead?.id) completeRecipientSet.add(String(project.projectLead.id));
    if (project.projectManager?.id) completeRecipientSet.add(String(project.projectManager.id));

    const completeRecipients = Array.from(completeRecipientSet);
    if (completeRecipients.length > 0) {
      await this.notificationService.create({
        message: `Project ${project.name} has been marked as completed`,
        users: completeRecipients,
        link: `/projects/${project.id}`,
        metadata: { module: 'project', projectId: project.id },
        type: NotificationType.PROJECT
      });
    }

    return updatedProject;
  }

  /**
   * Assign a user to a project with assignment details
   */
  async assignUserToProject(
    projectId: string,
    assignDto: AssignUserToProjectDto,
    currentUser: UserEntity
  ): Promise<ProjectUserAssignment> {
    const project = await this.projectRepository.findOne({
      where: { id: projectId },
      relations: ['users']
    });

    if (!project) {
      throw new Error(`Project with ID ${projectId} not found`);
    }

    const user = await this.userRepository.findOne({
      where: { id: assignDto.userId }
    });

    if (!user) {
      throw new Error(`User with ID ${assignDto.userId} not found`);
    }

    // Validate dates
    const startDate = assignDto.startDate || new Date();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Validate start date is not before project start date
    if (project.startingDate && startDate < project.startingDate) {
      throw new Error(
        `Start date cannot be before project start date (${project.startingDate.toISOString().split('T')[0]})`
      );
    }

    // Validate start date is not in the past
    if (startDate < today) {
      throw new Error('Start date cannot be in the past');
    }

    // Validate planned release date if provided
    if (assignDto.plannedReleaseDate) {
      if (assignDto.plannedReleaseDate < today) {
        throw new Error('Planned release date cannot be in the past');
      }

      if (assignDto.plannedReleaseDate < startDate) {
        throw new Error('Planned release date cannot be before start date');
      }

      if (project.endingDate && assignDto.plannedReleaseDate > project.endingDate) {
        throw new Error(
          `Planned release date cannot be after project end date (${project.endingDate.toISOString().split('T')[0]})`
        );
      }
    }

    // Check for overlapping assignments on the same project
    const existingAssignments = await this.assignmentRepository.find({
      where: {
        projectId,
        userId: assignDto.userId,
        isActive: true
      }
    });

    for (const existing of existingAssignments) {
      const existingStart = existing.startDate || existing.assignedDate;
      const existingEnd = existing.releaseDate || existing.plannedReleaseDate;

      const newStart = startDate;
      const newEnd = assignDto.plannedReleaseDate;

      // Check for overlap: newStart <= existingEnd AND newEnd >= existingStart
      // If existingEnd is null, assignment is open-ended
      // If newEnd is null, new assignment is open-ended
      const hasOverlap =
        (!existingEnd || newStart <= existingEnd) &&
        (!newEnd || !existingStart || newEnd >= existingStart);

      if (hasOverlap) {
        throw new Error(
          `User already has an overlapping assignment on this project from ${existingStart.toISOString().split('T')[0]}${existingEnd ? ` to ${existingEnd.toISOString().split('T')[0]}` : ' (open-ended)'}`
        );
      }
    }

    // Check if assignment already exists
    let assignment = await this.assignmentRepository.findOne({
      where: {
        projectId,
        userId: assignDto.userId
      }
    });

    if (assignment) {
      // Update existing assignment
      assignment.isActive = assignDto.isActive ?? true;
      assignment.startDate = startDate;
      assignment.plannedReleaseDate = assignDto.plannedReleaseDate || null;
      assignment.notes = assignDto.notes || assignment.notes;
      assignment.releaseDate = null; // Clear release date when re-assigning
    } else {
      // Create new assignment
      assignment = this.assignmentRepository.create({
        projectId,
        userId: assignDto.userId,
        project,
        user,
        isActive: assignDto.isActive ?? true,
        startDate: startDate,
        plannedReleaseDate: assignDto.plannedReleaseDate || null,
        notes: assignDto.notes || null
      });

      // Also add to the many-to-many relationship if not already there
      if (!project.users.some(u => u.id === user.id)) {
        project.users.push(user);
        await this.projectRepository.save(project);
      }
    }

    const savedAssignment = await this.assignmentRepository.save(assignment);

    // Log in timeline
    await this.projectTimelineService.log({
      projectId,
      userId: currentUser.id,
      action: 'user_assigned',
      details: `User ${user.name} assigned to project${assignDto.plannedReleaseDate ? ` until ${assignDto.plannedReleaseDate.toISOString().split('T')[0]}` : ''}`
    });

    // Send notification
    await this.notificationService.create({
      message: `You have been assigned to project ${project.name}`,
      users: [user.id],
      link: `/projects/${project.id}`,
      metadata: { module: 'project', projectId: project.id },
      type: NotificationType.PROJECT
    });

    return savedAssignment;
  }

  /**
   * Release a user from a project
   */
  async releaseUserFromProject(
    projectId: string,
    userId: string,
    releaseDto: ReleaseUserFromProjectDto,
    currentUser: UserEntity
  ): Promise<ProjectUserAssignment> {
    const assignment = await this.assignmentRepository.findOne({
      where: {
        projectId,
        userId
      },
      relations: ['project', 'user']
    });

    if (!assignment) {
      throw new Error(`User assignment not found for project ${projectId} and user ${userId}`);
    }

    assignment.isActive = false;
    assignment.releaseDate = releaseDto.releaseDate || new Date();
    assignment.notes = releaseDto.notes || assignment.notes;

    const savedAssignment = await this.assignmentRepository.save(assignment);

    // Log in timeline
    await this.projectTimelineService.log({
      projectId,
      userId: currentUser.id,
      action: 'user_released',
      details: `User ${assignment.user.name} released from project on ${assignment.releaseDate.toISOString().split('T')[0]}`
    });

    // Send notification
    await this.notificationService.create({
      message: `You have been released from project ${assignment.project.name}`,
      users: [userId],
      link: `/projects/${projectId}`,
      metadata: { module: 'project', projectId },
      type: NotificationType.PROJECT
    });

    return savedAssignment;
  }

  /**
   * Update user assignment details
   */
  async updateUserAssignment(
    projectId: string,
    userId: string,
    updateDto: UpdateUserAssignmentDto,
    currentUser: UserEntity
  ): Promise<ProjectUserAssignment> {
    const assignment = await this.assignmentRepository.findOne({
      where: {
        projectId,
        userId
      },
      relations: ['project', 'user']
    });

    if (!assignment) {
      throw new Error(`User assignment not found for project ${projectId} and user ${userId}`);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Validate start date if being updated
    if (updateDto.startDate !== undefined) {
      if (assignment.project.startingDate && updateDto.startDate < assignment.project.startingDate) {
        throw new Error(
          `Start date cannot be before project start date (${assignment.project.startingDate.toISOString().split('T')[0]})`
        );
      }

      if (updateDto.startDate < today) {
        throw new Error('Start date cannot be in the past');
      }
    }

    // Validate planned release date if being updated
    if (updateDto.plannedReleaseDate !== undefined && updateDto.plannedReleaseDate !== null) {
      if (updateDto.plannedReleaseDate < today) {
        throw new Error('Planned release date cannot be in the past');
      }

      const startDate = updateDto.startDate !== undefined ? updateDto.startDate : (assignment.startDate || assignment.assignedDate);
      if (updateDto.plannedReleaseDate < startDate) {
        throw new Error('Planned release date cannot be before start date');
      }

      if (assignment.project.endingDate && updateDto.plannedReleaseDate > assignment.project.endingDate) {
        throw new Error(
          `Planned release date cannot be after project end date (${assignment.project.endingDate.toISOString().split('T')[0]})`
        );
      }
    }

    // Check for overlapping assignments if start date or planned release date is being changed
    if (updateDto.startDate !== undefined || updateDto.plannedReleaseDate !== undefined) {
      const newStartDate = updateDto.startDate !== undefined ? updateDto.startDate : (assignment.startDate || assignment.assignedDate);
      const newEndDate = updateDto.plannedReleaseDate !== undefined ? updateDto.plannedReleaseDate : assignment.plannedReleaseDate;

      const existingAssignments = await this.assignmentRepository.find({
        where: {
          projectId,
          userId,
          isActive: true
        }
      });

      for (const existing of existingAssignments) {
        // Skip the current assignment being updated
        if (existing.id === assignment.id) {
          continue;
        }

        const existingStart = existing.startDate || existing.assignedDate;
        const existingEnd = existing.releaseDate || existing.plannedReleaseDate;

        const hasOverlap =
          (!existingEnd || newStartDate <= existingEnd) &&
          (!newEndDate || !existingStart || newEndDate >= existingStart);

        if (hasOverlap) {
          throw new Error(
            `User already has an overlapping assignment on this project from ${existingStart.toISOString().split('T')[0]}${existingEnd ? ` to ${existingEnd.toISOString().split('T')[0]}` : ' (open-ended)'}`
          );
        }
      }
    }

    if (updateDto.isActive !== undefined) {
      assignment.isActive = updateDto.isActive;
    }
    if (updateDto.startDate !== undefined) {
      assignment.startDate = updateDto.startDate;
    }
    if (updateDto.plannedReleaseDate !== undefined) {
      assignment.plannedReleaseDate = updateDto.plannedReleaseDate;
    }
    if (updateDto.releaseDate !== undefined) {
      assignment.releaseDate = updateDto.releaseDate;
    }
    if (updateDto.notes !== undefined) {
      assignment.notes = updateDto.notes;
    }

    const savedAssignment = await this.assignmentRepository.save(assignment);

    // Log in timeline
    await this.projectTimelineService.log({
      projectId,
      userId: currentUser.id,
      action: 'user_assignment_updated',
      details: `Assignment for user ${assignment.user.name} updated`
    });

    return savedAssignment;
  }

  /**
   * Get all user assignments for a project
   */
  async getProjectUserAssignments(projectId: string): Promise<ProjectUserAssignment[]> {
    return this.assignmentRepository.find({
      where: { projectId },
      relations: ['user', 'user.role', 'project'],
      order: {
        assignedDate: 'DESC'
      }
    });
  }

  /**
   * Get all project assignments for a user
   */
  async getUserProjectAssignments(userId: string): Promise<ProjectUserAssignment[]> {
    return this.assignmentRepository.find({
      where: { userId },
      relations: ['project', 'project.customer'],
      order: {
        assignedDate: 'DESC'
      }
    });
  }

  async exportProject(id: string): Promise<ExcelJS.Workbook> {
    const project = await this.projectRepository.findOne({
      where: { id },
      relations: [
        'users',
        'tasks',
        'tasks.assignees',
        'worklogs',
        'worklogs.user',
        'worklogs.task',
        'customer',
        'projectLead',
        'projectManager',
      ],
    });

    if (!project) {
      throw new BadRequestException('Project not found');
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Artha System';
    workbook.created = new Date();

    // Sheet 1: Project Details
    const detailsSheet = workbook.addWorksheet('Project Details');
    detailsSheet.columns = [
      { header: 'Property', key: 'property', width: 25 },
      { header: 'Value', key: 'value', width: 50 },
    ];
    detailsSheet.addRows([
      { property: 'Project Name', value: project.name },
      { property: 'Status', value: project.status },
      { property: 'Starting Date', value: project.startingDate ? `${new Date(project.startingDate).toLocaleDateString()} / ${CalendarUtil.adToBs(new Date(project.startingDate).toISOString().split('T')[0])} BS` : 'N/A' },
      { property: 'Ending Date', value: project.endingDate ? `${new Date(project.endingDate).toLocaleDateString()} / ${CalendarUtil.adToBs(new Date(project.endingDate).toISOString().split('T')[0])} BS` : 'N/A' },
      { property: 'Fiscal Year', value: project.fiscalYear },
      { property: 'Customer', value: project.customer?.name || 'N/A' },
      { property: 'Project Lead', value: project.projectLead?.name || 'N/A' },
      { property: 'Project Manager', value: project.projectManager?.name || 'N/A' },
      { property: 'Description', value: project.description?.replace(/(<([^>]+)>)/ig, '') }, // Strip HTML tags if any
    ]);
    detailsSheet.getRow(1).font = { bold: true };

    // Sheet 2: Members & Work Hours
    const membersSheet = workbook.addWorksheet('Members and Hours');
    membersSheet.columns = [
      { header: 'Name', key: 'name', width: 25 },
      { header: 'Email', key: 'email', width: 35 },
      { header: 'Total Logged Hours', key: 'hours', width: 20 },
    ];

    const userHoursMap = new Map<string, number>();
    
    // Initialize map with all project members
    project.users?.forEach(user => {
      userHoursMap.set(user.id, 0);
    });

    // Calculate hours from worklogs
    project.worklogs?.forEach(log => {
      if (log.user && log.startTime && log.endTime) {
        const start = new Date(log.startTime).getTime();
        const end = new Date(log.endTime).getTime();
        const hours = (end - start) / (1000 * 60 * 60);
        const current = userHoursMap.get(log.user.id) || 0;
        userHoursMap.set(log.user.id, current + hours);
      }
    });

    const memberRows = project.users?.map(user => ({
      name: user.name,
      email: user.email,
      hours: (userHoursMap.get(user.id) || 0).toFixed(2),
    })) || [];

    membersSheet.addRows(memberRows);
    membersSheet.getRow(1).font = { bold: true };

    // Sheet 3: Tasks
    const tasksSheet = workbook.addWorksheet('Tasks');
    tasksSheet.columns = [
      { header: 'Task Name', key: 'name', width: 40 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Priority', key: 'priority', width: 15 },
      { header: 'Budgeted Hours', key: 'budgeted', width: 15 },
      { header: 'Assignees', key: 'assignees', width: 40 },
      { header: 'Due Date', key: 'dueDate', width: 20 },
    ];

    const taskRows = project.tasks?.map(task => {
      let assigneesStr = 'Unassigned';
      if (task.assignees && task.assignees.length > 0) {
        assigneesStr = task.assignees.map(a => {
          let hours = 0;
          project.worklogs?.forEach(log => {
            if (log.task?.id === task.id && log.user?.id === a.id && log.startTime && log.endTime) {
              const start = new Date(log.startTime).getTime();
              const end = new Date(log.endTime).getTime();
              hours += (end - start) / (1000 * 60 * 60);
            }
          });
          return `${a.name} (${hours.toFixed(2)} hrs)`;
        }).join(', ');
      }
      
      const dueDateBs = task.dueDate ? CalendarUtil.adToBs(new Date(task.dueDate).toISOString().split('T')[0]) : '';
      
      return {
        name: task.name,
        status: task.status,
        priority: task.priority,
        budgeted: task.budgetedHours || 0,
        assignees: assigneesStr,
        dueDate: task.dueDate ? `${new Date(task.dueDate).toLocaleDateString()} / ${dueDateBs} BS` : 'N/A',
      };
    }) || [];

    tasksSheet.addRows(taskRows);
    tasksSheet.getRow(1).font = { bold: true };

    return workbook;
  }
}
