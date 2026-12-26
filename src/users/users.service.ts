import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Project } from 'src/projects/entities/project.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { Worklog } from 'src/worklog/entities/worklog.entity';
import { Attendance } from 'src/attendence/entities/attendence.entity';
import { Leave } from 'src/leave/entities/leave.entity';
import { CreateUsersDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserEntity } from 'src/auth/entity/user.entity';
import { UserStatusEnum } from 'src/auth/user-status.enum';
import { Connection, Repository, In } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { UserProfileEntity } from './entities/user.profile.entity';
import { UserBankDetailEntity } from './entities/user.bankdetail.entity';
import { UserContractEntity } from './entities/user.contractdocument.entity';
import { UserTrainningEntity } from './entities/user.trainingcertificate.entity';
import { UserDocumentEntity } from './entities/user.document.entity';
import { UserEducationDetailEntity } from './entities/user.educationdetail.entity';
import { UserHistoryService } from './services/user-history.service';
import { HistoryActionType } from './entities/user.history.entity';
import { AuthService } from 'src/auth/auth.service';
import { computeUserSummaryMetrics } from './utils/user-summary.helper';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private userRepository: Repository<UserEntity>,
    @InjectRepository(UserProfileEntity)
    private profileRepository: Repository<UserProfileEntity>,
    @InjectRepository(UserEducationDetailEntity)
    private educationRepository: Repository<UserEducationDetailEntity>,
    @InjectRepository(UserBankDetailEntity)
    private bankRepository: Repository<UserBankDetailEntity>,
    @InjectRepository(UserContractEntity)
    private contractRepository: Repository<UserContractEntity>,
    @InjectRepository(UserDocumentEntity)
    private documentRepository: Repository<UserDocumentEntity>,
    @InjectRepository(UserTrainningEntity)
    private trainingRepository: Repository<UserTrainningEntity>,

    private readonly authService: AuthService,
    private readonly userHistoryService: UserHistoryService
  ) {}

  async create(createUsersDto: CreateUsersDto, creatorId?: string) {
    const { email, name, role, hourlyRate, joinedDate } = createUsersDto;

    const user = await this.userRepository.findOne({ where: { email } });
    if (user) {
      throw new BadRequestException('User already exists');
    }
    const savedUser = await this.authService.create({
      email,
      name,
      username: name,
      roleId: role,
      hourlyRate: typeof hourlyRate === 'number' ? hourlyRate : 500,
      joinedDate: joinedDate ? new Date(joinedDate as any) : undefined,
      createdBy: creatorId || null,
      updatedBy: creatorId || null
    });

    return savedUser;
  }

  async createDetail(id, option, createUsersDto: any, file, destinationFolder?: string, modifierUser?: UserEntity) {
    const user = await this.userRepository.findOne(id);

    if (!user) {
      throw new BadRequestException('User not found');
    }

    let savedData;

    // Generate the file path relative to public folder
    let filePath = null;
    if (file) {
      // Store path relative to public folder, e.g., /document/bank/uuid.jpg
      const publicPath = destinationFolder ? destinationFolder.replace('public', '') : '/document';
      filePath = `${publicPath}/${file.filename}`;
    }

    // Conditionally include documentFile only for entities that support it
    const entitiesWithDocumentFile = ['bank', 'contract', 'document', 'training', 'education'];
    
    const dataToUpdate = {
      ...createUsersDto,
      user: user // Use the user entity relationship instead of userId
    };
    
    // Only add documentFile if this entity type supports it
    if (filePath && entitiesWithDocumentFile.includes(option)) {
      dataToUpdate['documentFile'] = filePath;
    }
    
    const repository = {
      bank: this.bankRepository,
      profile: this.profileRepository,
      contract: this.contractRepository,
      document: this.documentRepository,
      training: this.trainingRepository,
      education: this.educationRepository
    };

    const repo = repository[option];
    if (!repo) {
      throw new BadRequestException(
        `Repository for ${option} not found`
      );
    }

    // Check if a record already exists for this user
    const existingRecord = await repo.findOne({ where: { user: { id } } });
    
    // Determine action type based on option
    const actionTypeMap = {
      bank: HistoryActionType.OTHER,
      profile: HistoryActionType.PROFILE_UPDATE,
      contract: HistoryActionType.CONTRACT_UPDATE,
      document: HistoryActionType.OTHER,
      training: HistoryActionType.OTHER,
      education: HistoryActionType.OTHER
    };
    
    const actionType = actionTypeMap[option] || HistoryActionType.OTHER;
    
    if (existingRecord) {
      // Track changes for history if modifier user is provided
      if (modifierUser) {
        // Find significant changes to log
        const significantChanges = Object.keys(createUsersDto).filter(key => {
          // Skip non-significant fields
          if (['id', 'user', 'documentFile'].includes(key)) return false;
          
          return existingRecord[key] !== createUsersDto[key];
        });
        
        // Log each significant change
        for (const field of significantChanges) {
          await this.userHistoryService.createHistoryRecord(
            user,
            modifierUser,
            actionType,
            field,
            existingRecord[field],
            createUsersDto[field],
            `Updated ${option} detail: ${field}`
          );
        }
        
        // Special handling for department changes
        if (option === 'profile' && createUsersDto.departmentId !== existingRecord.departmentId) {
          await this.userHistoryService.createHistoryRecord(
            user,
            modifierUser,
            HistoryActionType.DEPARTMENT_CHANGE,
            'departmentId',
            existingRecord.departmentId,
            createUsersDto.departmentId,
            `User department changed`
          );
        }
      }
      
      // Update existing record
      const updateData = { ...createUsersDto };
      // Only add documentFile if this entity type supports it
      if (filePath && entitiesWithDocumentFile.includes(option)) {
        updateData['documentFile'] = filePath;
      }
      await repo.update(existingRecord.id, updateData);
      savedData = await repo.findOne({ where: { id: existingRecord.id } });
    } else {
      // Create new record
      const newRecord = repo.create(dataToUpdate);
      savedData = await repo.save(newRecord);
      
      // Log creation of new record
      if (modifierUser) {
        await this.userHistoryService.createHistoryRecord(
          user,
          modifierUser,
          actionType,
          option,
          null,
          'Record created',
          `Created new ${option} record`
        );
        
        // Special case for department creation
        if (option === 'profile' && createUsersDto.departmentId) {
          await this.userHistoryService.createHistoryRecord(
            user,
            modifierUser,
            HistoryActionType.DEPARTMENT_CHANGE,
            'departmentId',
            null,
            createUsersDto.departmentId,
            `User department set`
          );
        }
      }
    }
    
    return savedData;
  }

  async findAll(status?: string) {
    const where: any = {};
    if (status && status !== 'all') {
      where.status = status;
    }
    const users = await this.userRepository.find({
      where,
      relations: ['role', 'profile', 'profile.department', 'bank_detail', 'projects'],
      order: { createdAt: 'DESC' }
    });

    const creatorIds = Array.from(new Set(users.map(u => u.createdBy).filter((id): id is string => Boolean(id))));
    let creatorMap = new Map<string, any>();
    if (creatorIds.length > 0) {
      try {
        const creators = await this.userRepository.find({
          where: { id: In(creatorIds) },
          select: ['id', 'name', 'email', 'avatar']
        });
        creatorMap = new Map(creators.map(c => [c.id, c]));
      } catch (e) {
        console.error('Failed to batch resolve creators for users:', e);
      }
    }

    return users.map(u => ({
      ...u,
      creator: u.createdBy ? (creatorMap.get(u.createdBy) || null) : null
    }));
  }

  /**
   * List active users (lightweight endpoint, no full user management permission required)
   * Returns only active users with minimal fields needed for dropdowns/selects
   */
  async listActiveUsers() {
    return this.userRepository.find({
      where: { status: UserStatusEnum.ACTIVE },
      relations: ['role'],
      select: ['id', 'name', 'email', 'username', 'status'],
      order: { name: 'ASC' }
    });
  }

  async findByRoles(roleNames: string[]) {
    // Normalize role names for case-insensitive matching
    const normalizedRoles = roleNames.map(name => name.toLowerCase());
    
    // Build a query to match exact roles or roles containing the name
    // This handles both exact matches and cases like "projectmanager" when searching for "manager"
    const queryBuilder = this.userRepository.createQueryBuilder('user')
      .leftJoinAndSelect('user.role', 'role');
    
    // Build the WHERE conditions to match roles
    const whereConditions = [];
    const params = {};
    
    normalizedRoles.forEach((roleName, index) => {
      // Add condition for exact match
      whereConditions.push(`LOWER(role.name) = :exactRole${index}`);
      params[`exactRole${index}`] = roleName;
      
      // Add condition for partial match (e.g., 'projectmanager' contains 'manager')
      whereConditions.push(`LOWER(role.name) LIKE :partialRole${index}`);
      params[`partialRole${index}`] = `%${roleName}%`;
    });
    
    queryBuilder.where(`(${whereConditions.join(' OR ')})`).setParameters(params);    
    return queryBuilder.getMany();
  }

  async findOne(id: string) {
    const user = await this.userRepository.findOne({
      where: { id },
      relations: [
        'role',
        'bank_detail',
        'profile',
        'education_detail',
        'trainning_detail',
        'contract_detail',
        'document'
      ]
    });
    
    if (!user) {
      throw new BadRequestException('User not found');
    }
    
    if (user.createdBy) {
      try {
        const creator = await this.userRepository.findOne({
          where: { id: user.createdBy },
          select: ['id', 'name', 'email', 'avatar']
        });
        (user as any).creator = creator || null;
      } catch (e) {
        (user as any).creator = null;
      }
    } else {
      (user as any).creator = null;
    }
    return user;
  }

  async update(id: string, updateUserDto: UpdateUserDto, modifierUser?: UserEntity) {
    const user = await this.userRepository.findOne(id);
    if (!user) {
      throw new BadRequestException('User not found');
    }

    // Convert role field to roleId if provided (matching create behavior)
    const updateData: any = { ...updateUserDto };
    
    // Always convert role to roleId if role field exists to prevent TypeORM errors
    if (updateUserDto.role) {
      // Track role changes in history only if the role actually changed
      if (user.roleId !== updateUserDto.role) {
        // TypeScript-safe approach to get role name
        const oldRole: any = await this.userRepository.manager.findOne('role', user.roleId);
        const newRole: any = await this.userRepository.manager.findOne('role', updateUserDto.role);
        
        const oldRoleName = oldRole && oldRole.name ? oldRole.name : 'unknown';
        const newRoleName = newRole && newRole.name ? newRole.name : 'unknown';
              
        // Always record role changes, even without a modifier user (use system as default)
        const modifier = modifierUser || await this.findSystemUser();
        await this.userHistoryService.createHistoryRecord(
          user,
          modifier,
          HistoryActionType.ROLE_CHANGE,
          'role',
          oldRoleName,
          newRoleName,
          `User role changed from ${oldRoleName} to ${newRoleName} by ${modifier.name}`
        );
      }
      
      // Always convert role to roleId and remove role field to avoid TypeORM constraint errors
      updateData.roleId = updateUserDto.role;
      delete updateData.role;
    }
    
    // Track hourly rate changes
    if (typeof updateUserDto.hourlyRate === 'number' && user.hourlyRate !== updateUserDto.hourlyRate) {
      const modifier = modifierUser || await this.findSystemUser();
      await this.userHistoryService.createHistoryRecord(
        user,
        modifier,
        HistoryActionType.OTHER,
        'hourlyRate',
        user.hourlyRate,
        updateUserDto.hourlyRate,
        `Hourly rate updated from ${user.hourlyRate} to ${updateUserDto.hourlyRate}`
      );
      
      updateData.hourlyRate = updateUserDto.hourlyRate;
    }
    
    // Track name changes
    if (updateUserDto.name && user.name !== updateUserDto.name) {
      const modifier = modifierUser || await this.findSystemUser();
      await this.userHistoryService.createHistoryRecord(
        user,
        modifier,
        HistoryActionType.PROFILE_UPDATE,
        'name',
        user.name,
        updateUserDto.name,
        `User name changed from ${user.name} to ${updateUserDto.name}`
      );
    }
    
    // Track email changes
    if (updateUserDto.email && user.email !== updateUserDto.email) {
      const modifier = modifierUser || await this.findSystemUser();
      await this.userHistoryService.createHistoryRecord(
        user,
        modifier,
        HistoryActionType.PROFILE_UPDATE,
        'email',
        user.email,
        updateUserDto.email,
        `User email changed from ${user.email} to ${updateUserDto.email}`
      );
    }
    
    // Handle joinedDate changes - Only Admin and Super Admin can edit joinedDate
    if (updateUserDto.joinedDate !== undefined) {
      const roleName = modifierUser?.role?.name?.toLowerCase() || '';
      const canEditJoinedDate =
        roleName === 'admin' ||
        roleName === 'superuser' ||
        roleName === 'super admin' ||
        roleName === 'super_user' ||
        roleName === 'administrator' ||
        roleName.includes('admin') ||
        roleName.includes('super');
      if (modifierUser && !canEditJoinedDate) {
        delete updateData.joinedDate;
      } else {
        const newJoinedDate = updateUserDto.joinedDate ? new Date(updateUserDto.joinedDate as any) : null;
        updateData.joinedDate = newJoinedDate;

        const currentJoinedDateStr = user.joinedDate ? new Date(user.joinedDate).toISOString().split('T')[0] : '';
        const newJoinedDateStr = newJoinedDate ? newJoinedDate.toISOString().split('T')[0] : '';

        if (currentJoinedDateStr !== newJoinedDateStr) {
          const modifier = modifierUser || await this.findSystemUser();
          await this.userHistoryService.createHistoryRecord(
            user,
            modifier,
            HistoryActionType.PROFILE_UPDATE,
            'joinedDate',
            currentJoinedDateStr || 'None',
            newJoinedDateStr || 'None',
            `Joined date changed from ${currentJoinedDateStr || 'None'} to ${newJoinedDateStr || 'None'} by ${modifier.name}`
          );
        }
      }
    }

    // Use the auth service's update method which has proper validation and role handling
    // Pass along the modifier user for history tracking
    if (modifierUser?.id) {
      updateData.updatedBy = modifierUser.id;
    }
    return await this.authService.update(id, updateData, modifierUser);
  }

  remove(id: string) {
    return `This action removes a #${id} user`;
  }
  
  /**
   * Updates the user's last active timestamp
   * @param userId The ID of the user
   * @param timestamp The timestamp of the last activity
   */
  async updateLastActive(userId: string, timestamp: Date) {
    try {
      // Validate userId first to avoid unnecessary DB lookups
      if (!userId || typeof userId !== 'string' || userId.trim() === '') {
        console.warn('Invalid userId provided for activity tracking');
        return { affected: 0, success: false, message: 'Invalid user ID' };
      }
      
      let user;
      try {
        user = await this.userRepository.findOne({ where: { id: userId } });
      } catch (findError) {
        try {
          user = await this.userRepository.findOne(userId);
        } catch (secondError) {
          console.error('Both findOne attempts failed:', secondError.message);
          return { affected: 0, success: false, message: 'Failed to locate user record' };
        }
      }
      
      if (!user) {
        console.warn(`User not found with ID: ${userId}`);
        return { affected: 0, success: false, message: 'User not found' };
      }
      
      // Throttle DB updates: Skip update if user.lastActiveAt was updated within the last 5 minutes (300,000 ms)
      const FIVE_MINUTES_MS = 5 * 60 * 1000;
      if (user.lastActiveAt && (timestamp.getTime() - new Date(user.lastActiveAt).getTime() < FIVE_MINUTES_MS)) {
        return { affected: 0, success: true, message: 'Activity update throttled (already recent)' };
      }
      
      try {
        // Update only the lastActiveAt field
        const updateResult = await this.userRepository.update(userId, {
          lastActiveAt: timestamp
        });
        
        return { ...updateResult, success: true };
      } catch (updateError) {
        console.error('Failed to update lastActiveAt:', updateError.message);
        return { affected: 0, success: false, message: 'Failed to update activity time' };
      }
    } catch (error) {
      return { affected: 0, success: false, message: error.message || 'Unknown error' };
    }
  }
  
  async findUserDocument(userId: string, documentId: string) {
    return this.documentRepository.findOne({
      where: {
        id: documentId,
        user: { id: userId }
      }
    });
  }
  
  async findUserBankDetail(userId: string, bankDetailId: string) {
    return this.bankRepository.findOne({
      where: {
        id: bankDetailId,
        user: { id: userId }
      }
    });
  }
  
  async findUserEducationDetail(userId: string, educationDetailId: string) {
    return this.educationRepository.findOne({
      where: {
        id: educationDetailId,
        user: { id: userId }
      }
    });
  }
  
  async findUserTrainingCertificate(userId: string, trainingId: string) {
    return this.trainingRepository.findOne({
      where: {
        id: trainingId,
        user: { id: userId }
      }
    });
  }
  
  async deleteUserDocument(documentId: string, modifierUser?: UserEntity) {
    const document = await this.documentRepository.findOne(documentId, { relations: ['user'] });
    
    if (!document) {
      throw new BadRequestException('Document not found');
    }
    
    // Track history if modifier user is provided
    if (modifierUser) {
      await this.userHistoryService.createHistoryRecord(
        document.user,
        modifierUser,
        HistoryActionType.OTHER,
        'document',
        JSON.stringify({ id: document.id, type: document.documentType }),
        null,
        `Document ${document.documentType || 'file'} deleted`
      );
    }
    
    return this.documentRepository.remove(document);
  }
  
  async verifyUserDetails(id: string, detailType: string | null, verifier: UserEntity) {
    const user = await this.userRepository.findOne(id);
    if (!user) {
      throw new BadRequestException('User not found');
    }
    
    // Determine which repositories to update based on detailType
    const repositories = detailType 
      ? this.getRepositoryByType(detailType)
      : {
          profile: this.profileRepository,
          bank: this.bankRepository,
          contract: this.contractRepository,
          document: this.documentRepository,
          training: this.trainingRepository,
          education: this.educationRepository
        };
    
    const results = {};
    
    // Update each repository
    for (const [type, repo] of Object.entries(repositories)) {
      const records = await repo.find({ where: { user: { id } } });
      
      if (records && records.length > 0) {
        for (const record of records) {
          // Skip already verified records
          if (record.isVerified) continue;
          
          // Update verification fields
          await repo.update(record.id, {
            isVerified: true,
            verifiedById: verifier.id,
            verifiedAt: new Date()
          });
          
          // Log the verification action
          await this.userHistoryService.createHistoryRecord(
            user,
            verifier,
            HistoryActionType.VERIFICATION,
            type,
            'Unverified',
            'Verified',
            `${type} details verified by ${verifier.name}`
          );
        }
        
        results[type] = `${type} details verified`;
      } else {
        results[type] = `No ${type} details found`;
      }
    }
    
    return {
      message: 'Verification completed',
      details: results
    };
  }
  
  private getRepositoryByType(detailType: string) {
    const repositories = {
      profile: this.profileRepository,
      bank: this.bankRepository,
      contract: this.contractRepository,
      document: this.documentRepository,
      training: this.trainingRepository,
      education: this.educationRepository
    };
    
    if (!repositories[detailType]) {
      throw new BadRequestException(`Invalid detail type: ${detailType}`);
    }
    
    return { [detailType]: repositories[detailType] };
  }
  
  /**
   * Get or create a system user for history tracking when no modifier is available
   * This ensures history records always have a modifier, even for system-level changes
   */
  private async findSystemUser(): Promise<UserEntity> {
    // First try to find the system user
    const systemUser = await this.userRepository.findOne({ 
      where: { email: 'system@artha.local' } 
    });
    
    if (systemUser) {
      return systemUser;
    }
    
    // If system user doesn't exist, use the first admin user
    const adminUser = await this.userRepository
      .createQueryBuilder('user')
      .innerJoin('user.role', 'role')
      .where('role.name = :roleName', { roleName: 'Admin' })
      .getOne();
      
    if (adminUser) {
      return adminUser;
    }
    
    // As a last resort, use the first user in the system
    const firstUser = await this.userRepository.findOne({});
    if (firstUser) {
      return firstUser;
    }
    
    // This should never happen in a production system
    throw new Error('No users found in the system for history tracking');
  }

  /**
   * Admin / self summary & performance report for a single user
   */
  async getUserSummaryReport(userId: string, days?: number) {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      relations: ['role', 'profile', 'profile.department']
    });
    if (!user) {
      throw new NotFoundException(`User ${userId} not found`);
    }

    const since =
      days && days > 0 ? new Date(Date.now() - days * 86400000) : null;
    const sinceDateStr = since ? since.toISOString().slice(0, 10) : null;
    const manager = this.userRepository.manager;

    const safeRun = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await fn();
      } catch (_err) {
        return fallback;
      }
    };

    const [projectsRaw, tasksRaw, worklogsRaw, attendanceRaw, leavesRaw] =
      await Promise.all([
        safeRun(async () => {
          const qb = manager
            .getRepository(Project)
            .createQueryBuilder('project')
            .leftJoin('project.users', 'member')
            .leftJoin('project.projectLead', 'lead')
            .leftJoin('project.projectManager', 'pm')
            .where('member.id = :userId OR lead.id = :userId OR pm.id = :userId', {
              userId
            })
            .select([
              'project.id',
              'project.name',
              'project.status',
              'project.endingDate',
              'lead.id'
            ])
            .orderBy('project.updatedAt', 'DESC')
            .take(50);
          const rows = await qb.getMany();
          const seen = new Set<string>();
          return rows
            .filter((p) => {
              if (seen.has(p.id)) return false;
              seen.add(p.id);
              return true;
            })
            .map((p: any) => ({
              id: p.id,
              name: p.name,
              status: p.status,
              dueDate: p.endingDate || null,
              isLead: p.projectLead?.id === userId
            }));
        }, []),
        safeRun(async () => {
          const qb = manager
            .getRepository(Task)
            .createQueryBuilder('task')
            .innerJoin('task.assignees', 'assignee', 'assignee.id = :userId', {
              userId
            })
            .leftJoinAndSelect('task.project', 'project')
            .orderBy('task.updatedAt', 'DESC')
            .take(100);
          if (since) {
            qb.andWhere('task.updatedAt >= :since', { since });
          }
          const rows = await qb.getMany();
          return rows.map((t: any) => ({
            id: t.id,
            name: t.name,
            status: t.status,
            dueDate: t.dueDate || null,
            projectName: t.project?.name || null
          }));
        }, []),
        safeRun(async () => {
          const qb = manager
            .getRepository(Worklog)
            .createQueryBuilder('worklog')
            .leftJoinAndSelect('worklog.project', 'project')
            .leftJoinAndSelect('worklog.task', 'task')
            .where('worklog.userId = :userId', { userId })
            .orderBy('worklog.startTime', 'DESC')
            .take(200);
          if (since) {
            qb.andWhere('worklog.startTime >= :since', { since });
          }
          const rows = await qb.getMany();
          return rows.map((w: any) => ({
            id: w.id,
            startTime: w.startTime || null,
            endTime: w.endTime || null,
            status: w.status,
            description: w.description || '',
            projectName: w.project?.name || null,
            taskName: w.task?.name || null
          }));
        }, []),
        safeRun(async () => {
          const qb = manager
            .getRepository(Attendance)
            .createQueryBuilder('att')
            .where('att.userId = :userId', { userId })
            .orderBy('att.date', 'DESC')
            .take(200);
          if (sinceDateStr) {
            qb.andWhere('att.date >= :sinceDateStr', { sinceDateStr });
          }
          return qb.getMany();
        }, []),
        safeRun(async () => {
          const qb = manager
            .getRepository(Leave)
            .createQueryBuilder('leave')
            .leftJoinAndSelect('leave.leaveType', 'leaveType')
            .where('leave.userId = :userId', { userId })
            .orderBy('leave.startDate', 'DESC')
            .take(100);
          if (sinceDateStr) {
            qb.andWhere('leave.startDate >= :sinceDateStr', { sinceDateStr });
          }
          const rows = await qb.getMany();
          return rows.map((l: any) => ({
            id: l.id,
            startDate: l.startDate,
            endDate: l.endDate,
            status: l.status,
            type: l.type,
            leaveTypeName: l.leaveType?.name || l.type || 'Leave',
            isFractional: l.isFractional,
            fractionalDuration: l.fractionalDuration,
            customDates: l.customDates
          }));
        }, [])
      ]);

    const metrics = computeUserSummaryMetrics({
      projects: projectsRaw,
      tasks: tasksRaw,
      worklogs: worklogsRaw,
      attendance: attendanceRaw,
      leaves: leavesRaw
    });

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        status: user.status,
        joinedDate: user.joinedDate || null,
        hourlyRate: user.hourlyRate ?? null,
        role: user.role?.displayName || user.role?.name || 'User',
        department: (user.profile as any)?.department?.name || null
      },
      periodDays: days || null,
      generatedAt: new Date().toISOString(),
      ...metrics
    };
  }
}
