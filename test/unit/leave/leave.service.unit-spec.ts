import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { LeaveService } from 'src/leave/leave.service';
import { Leave } from 'src/leave/entities/leave.entity';
import { LeaveLedgerAction } from 'src/leave/entities/leave-balance-ledger.entity';
import { LeaveType } from 'src/leave-type/entities/leave-type.entity';
import { Project } from 'src/projects/entities/project.entity';
import { Holiday } from 'src/holiday/entities/holiday.entity';
import { NotificationService } from 'src/notification/notification.service';
import { UserLeaveBalanceService } from 'src/leave/user-leave-balance.service';
import { UserLeaveBalance } from 'src/leave/entities/user-leave-balance.entity';
import {
  LeaveBalanceLedger,
  LeaveLedgerChangeType,
} from 'src/leave/entities/leave-balance-ledger.entity';
import { UserEntity } from 'src/auth/entity/user.entity';

const SUPERADMIN_ID = '11111111-1111-4111-8111-111111111111';
const EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222';
const LEAVE_ID = '33333333-3333-4333-8333-333333333333';

describe('LeaveService (approvals queue & approved-by-me)', () => {
  let service: LeaveService;
  let leaveRepository: any;
  let userLeaveBalanceService: any;
  let notificationService: any;

  beforeEach(async () => {
    const userFindOne = jest.fn().mockResolvedValue({
      id: SUPERADMIN_ID,
      name: 'Super Admin',
      role: { name: 'superuser' },
    });

    const queryBuilderMock = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };

    leaveRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      save: jest.fn((entity) => Promise.resolve(entity)),
      createQueryBuilder: jest.fn(() => queryBuilderMock),
      manager: {
        getRepository: jest.fn(() => ({ findOne: userFindOne })),
      },
      _queryBuilderMock: queryBuilderMock,
      _userFindOne: userFindOne,
    };

    userLeaveBalanceService = {
      updateUsedDays: jest.fn().mockResolvedValue(undefined),
      revertPendingDays: jest.fn().mockResolvedValue(undefined),
      revertUsedDays: jest.fn().mockResolvedValue(undefined),
    };

    notificationService = {
      create: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeaveService,
        { provide: getRepositoryToken(Leave), useValue: leaveRepository },
        { provide: getRepositoryToken(LeaveType), useValue: {} },
        { provide: getRepositoryToken(Project), useValue: {} },
        { provide: getRepositoryToken(Holiday), useValue: {} },
        { provide: NotificationService, useValue: notificationService },
        { provide: UserLeaveBalanceService, useValue: userLeaveBalanceService },
      ],
    }).compile();

    service = module.get<LeaveService>(LeaveService);
  });

  it('should filter superuser/superadmin pending approvals to actionable statuses only and exclude self', async () => {
    leaveRepository.find.mockResolvedValue([
      {
        id: 'leave-pending',
        status: 'pending',
        user: { id: EMPLOYEE_ID },
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
      {
        id: 'leave-own',
        status: 'pending',
        user: { id: SUPERADMIN_ID },
        createdAt: new Date('2026-12-01T11:00:00Z'),
      },
    ]);

    const result = await service.getLeavesForApproval(SUPERADMIN_ID);

    expect(leaveRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { status: 'pending' },
          { status: 'approved_by_manager' },
          { status: 'clarification_requested' },
        ],
      }),
    );
    expect(result.map((r) => r.id)).toEqual(['leave-pending']);
  });

  it('should also support superadmin role name in getLeavesForApproval', async () => {
    leaveRepository._userFindOne.mockResolvedValue({
      id: SUPERADMIN_ID,
      name: 'Super Admin',
      role: { name: 'superadmin' },
    });
    leaveRepository.find.mockResolvedValue([]);

    const result = await service.getLeavesForApproval(SUPERADMIN_ID);

    expect(result).toEqual([]);
    expect(leaveRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { status: 'pending' },
          { status: 'approved_by_manager' },
          { status: 'clarification_requested' },
        ],
      }),
    );
  });

  it('should reject approving an already approved or rejected leave', async () => {
    leaveRepository.findOne.mockResolvedValue({
      id: LEAVE_ID,
      status: 'approved',
      startDate: '2026-12-09',
      endDate: '2026-12-09',
      user: { id: EMPLOYEE_ID },
      leaveType: { id: 'lt-1', name: 'Annual Leave' },
    });

    await expect(service.approve(LEAVE_ID, SUPERADMIN_ID)).rejects.toThrow(
      BadRequestException,
    );
    expect(userLeaveBalanceService.updateUsedDays).not.toHaveBeenCalled();
  });

  it('should approve pending leave as superuser and set adminApproverId without setting managerApproverId', async () => {
    leaveRepository.findOne.mockResolvedValue({
      id: LEAVE_ID,
      status: 'pending',
      startDate: '2026-12-09',
      endDate: '2026-12-09',
      user: { id: EMPLOYEE_ID },
      leaveType: { id: 'lt-1', name: 'Annual Leave' },
    });

    const saved = await service.approve(LEAVE_ID, SUPERADMIN_ID);

    expect(saved.status).toBe('approved');
    expect(saved.adminApproverId).toBe(SUPERADMIN_ID);
    expect(saved.managerApproverId).toBeUndefined();
    expect(userLeaveBalanceService.updateUsedDays).toHaveBeenCalledTimes(1);
  });

  it('should return approved-by-me leaves sorted by approval time descending', async () => {
    const older = {
      id: 'leave-1',
      status: 'approved',
      adminApproverId: SUPERADMIN_ID,
      adminApprovalTime: new Date('2026-12-01T08:00:00Z'),
      createdAt: new Date('2026-11-30T08:00:00Z'),
    };
    const newer = {
      id: 'leave-2',
      status: 'approved',
      adminApproverId: SUPERADMIN_ID,
      adminApprovalTime: new Date('2026-12-01T12:00:00Z'),
      createdAt: new Date('2026-11-30T09:00:00Z'),
    };
    leaveRepository._queryBuilderMock.getMany.mockResolvedValue([older, newer]);

    const result = await service.getApprovedLeavesByUser(SUPERADMIN_ID);

    expect(result.map((l) => l.id)).toEqual(['leave-2', 'leave-1']);
    expect(leaveRepository._queryBuilderMock.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('leave.adminApproverId = :userId'),
      expect.objectContaining({
        userId: SUPERADMIN_ID,
        approvedStatus: 'approved',
      }),
    );
  });

  it('should return all leaves across statuses (excluding self) for superadmin in getAllLeavesForApproval', async () => {
    leaveRepository.find.mockResolvedValue([
      {
        id: 'leave-approved',
        status: 'approved',
        user: { id: EMPLOYEE_ID },
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
      {
        id: 'leave-rejected',
        status: 'rejected',
        user: { id: EMPLOYEE_ID },
        createdAt: new Date('2026-12-01T11:00:00Z'),
      },
      {
        id: 'leave-own',
        status: 'pending',
        user: { id: SUPERADMIN_ID },
        createdAt: new Date('2026-12-01T12:00:00Z'),
      },
    ]);

    const result = await service.getAllLeavesForApproval(SUPERADMIN_ID);

    expect(result.map((l) => l.id)).toEqual(['leave-rejected', 'leave-approved']);
  });

  it('should refuse an already-approved leave as superadmin and restore used leave days', async () => {
    leaveRepository.findOne.mockResolvedValue({
      id: LEAVE_ID,
      status: 'approved',
      startDate: '2026-12-09',
      endDate: '2026-12-10',
      user: { id: EMPLOYEE_ID },
      leaveType: { id: 'lt-1', name: 'Annual Leave' },
    });

    const saved = await service.reject(LEAVE_ID, SUPERADMIN_ID);

    expect(saved.status).toBe('rejected');
    expect(userLeaveBalanceService.revertUsedDays).toHaveBeenCalledWith(
      EMPLOYEE_ID,
      'lt-1',
      2026,
      2,
      LEAVE_ID,
      SUPERADMIN_ID,
    );
    expect(userLeaveBalanceService.revertPendingDays).not.toHaveBeenCalled();
  });

  it('should reject refusing an already-approved leave by non-admin manager', async () => {
    leaveRepository._userFindOne.mockResolvedValue({
      id: SUPERADMIN_ID,
      name: 'Manager',
      role: { name: 'manager' },
    });
    leaveRepository.findOne.mockResolvedValue({
      id: LEAVE_ID,
      status: 'approved',
      startDate: '2026-12-09',
      endDate: '2026-12-09',
      user: { id: EMPLOYEE_ID },
      leaveType: { id: 'lt-1', name: 'Annual Leave' },
    });

    await expect(service.reject(LEAVE_ID, SUPERADMIN_ID)).rejects.toThrow(
      ForbiddenException,
    );
    expect(userLeaveBalanceService.revertUsedDays).not.toHaveBeenCalled();
  });

  it('should revert pending days when rejecting a pending leave', async () => {
    leaveRepository.findOne.mockResolvedValue({
      id: LEAVE_ID,
      status: 'pending',
      startDate: '2026-12-09',
      endDate: '2026-12-09',
      user: { id: EMPLOYEE_ID },
      leaveType: { id: 'lt-1', name: 'Annual Leave' },
    });

    const saved = await service.reject(LEAVE_ID, SUPERADMIN_ID);

    expect(saved.status).toBe('rejected');
    expect(userLeaveBalanceService.revertPendingDays).toHaveBeenCalledWith(
      EMPLOYEE_ID,
      'lt-1',
      2026,
      1,
      LEAVE_ID,
      LeaveLedgerAction.LEAVE_REJECTION,
      SUPERADMIN_ID,
    );
    expect(userLeaveBalanceService.revertUsedDays).not.toHaveBeenCalled();
  });
});

describe('UserLeaveBalanceService (revertUsedDays)', () => {
  it('should decrease usedDays (increasing remainingDays) and log a CREDIT ledger entry', async () => {
    const balanceRecord = Object.assign(new UserLeaveBalance(), {
      userId: EMPLOYEE_ID,
      leaveTypeId: 'lt-1',
      year: 2026,
      allocatedDays: 12,
      carriedOverDays: 0,
      usedDays: 3,
      pendingDays: 0,
    });

    const balanceRepo = {
      findOne: jest.fn().mockResolvedValue(balanceRecord),
      save: jest.fn((b) => Promise.resolve(b)),
    };
    const ledgerRepo = {
      create: jest.fn((entry) => entry),
      save: jest.fn((entry) => Promise.resolve(entry)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserLeaveBalanceService,
        { provide: getRepositoryToken(UserLeaveBalance), useValue: balanceRepo },
        { provide: getRepositoryToken(LeaveBalanceLedger), useValue: ledgerRepo },
        { provide: getRepositoryToken(LeaveType), useValue: {} },
        { provide: getRepositoryToken(UserEntity), useValue: {} },
      ],
    }).compile();

    const balanceService = module.get<UserLeaveBalanceService>(UserLeaveBalanceService);

    await balanceService.revertUsedDays(EMPLOYEE_ID, 'lt-1', 2026, 2, LEAVE_ID, SUPERADMIN_ID);

    expect(balanceRecord.usedDays).toBe(1);
    expect(balanceRecord.remainingDays).toBe(11);
    expect(balanceRepo.save).toHaveBeenCalledWith(balanceRecord);
    expect(ledgerRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: EMPLOYEE_ID,
        action: LeaveLedgerAction.LEAVE_REJECTION,
        changeType: LeaveLedgerChangeType.CREDIT,
        days: 2,
        resultingBalance: 11,
        referenceId: LEAVE_ID,
        createdById: SUPERADMIN_ID,
      }),
    );
  });
});
