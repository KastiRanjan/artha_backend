import {
  computeLeaveDays,
  computeUserSummaryMetrics,
  computeWorklogHours
} from 'src/users/utils/user-summary.helper';

describe('user-summary.helper', () => {
  it('computes worklog hours and leave days accurately', () => {
    expect(
      computeWorklogHours('2026-12-20T09:00:00Z', '2026-12-20T12:30:00Z')
    ).toBe(3.5);
    expect(computeWorklogHours('2026-12-20T12:00:00Z', '2026-12-20T10:00:00Z')).toBe(0);

    expect(
      computeLeaveDays({ startDate: '2026-12-01', endDate: '2026-12-03' })
    ).toBe(3);
    expect(
      computeLeaveDays({ isFractional: true, fractionalDuration: 4 })
    ).toBe(0.5);
    expect(computeLeaveDays({ customDates: ['2026-12-01', '2026-12-05'] })).toBe(2);
  });

  it('aggregates projects, tasks, overdue counts, worklog approvals, and leave totals', () => {
    const now = new Date('2026-12-26T12:00:00Z');
    const summary = computeUserSummaryMetrics({
      now,
      projects: [
        { id: 'p1', name: 'Audit FY82/83', status: 'active', isLead: true },
        { id: 'p2', name: 'Tax Review', status: 'completed', isLead: false }
      ],
      tasks: [
        { id: 't1', name: 'TB Check', status: 'completed', dueDate: '2026-12-20' },
        { id: 't2', name: 'VAT Recon', status: 'in_progress', dueDate: '2026-12-22' }, // overdue
        { id: 't3', name: 'Signoff', status: 'open', dueDate: '2026-12-30' }
      ],
      worklogs: [
        { id: 'w1', startTime: '2026-12-20T09:00:00Z', endTime: '2026-12-20T13:00:00Z', status: 'approved' },
        { id: 'w2', startTime: '2026-12-21T09:00:00Z', endTime: '2026-12-21T11:30:00Z', status: 'pending' },
        { id: 'w3', startTime: '2026-12-22T09:00:00Z', endTime: '2026-12-22T10:00:00Z', status: 'rejected' }
      ],
      attendance: [
        { id: 'a1', date: '2026-12-25', clockIn: '09:00' },
        { id: 'a2', date: '2026-12-24', clockIn: '09:10' }
      ],
      leaves: [
        { id: 'l1', startDate: '2026-12-10', endDate: '2026-12-11', status: 'approved', leaveTypeName: 'Sick' },
        { id: 'l2', startDate: '2026-12-29', endDate: '2026-12-29', status: 'pending', leaveTypeName: 'Annual' }
      ]
    });

    expect(summary.projects).toMatchObject({ total: 2, active: 1, completed: 1, leadCount: 1 });
    expect(summary.tasks).toMatchObject({ total: 3, completed: 1, inProgress: 1, open: 1, overdue: 1, completionRate: 33 });
    expect(summary.worklogs).toMatchObject({ entryCount: 3, totalHours: 7.5, approvedHours: 4, pendingHours: 2.5, rejectedCount: 1 });
    expect(summary.attendance).toMatchObject({ daysLogged: 2, lastCheckIn: '2026-12-25' });
    expect(summary.leave).toMatchObject({ approvedCount: 1, pendingCount: 1, totalApprovedDays: 2 });
  });
});
