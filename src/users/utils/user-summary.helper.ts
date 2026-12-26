export interface UserSummaryMetricsInput {
  projects: Array<{
    id: string;
    name: string;
    status?: string;
    dueDate?: string | Date | null;
    isLead?: boolean;
  }>;
  tasks: Array<{
    id: string;
    name: string;
    status?: string;
    dueDate?: string | Date | null;
    projectName?: string | null;
  }>;
  worklogs: Array<{
    id: string;
    startTime?: string | Date | null;
    endTime?: string | Date | null;
    status?: string;
    description?: string | null;
    projectName?: string | null;
    taskName?: string | null;
  }>;
  attendance: Array<{
    id: string;
    date?: string | null;
    clockIn?: string | null;
    clockOut?: string | null;
  }>;
  leaves: Array<{
    id: string;
    startDate?: string | null;
    endDate?: string | null;
    status?: string;
    type?: string | null;
    leaveTypeName?: string | null;
    isFractional?: boolean;
    fractionalDuration?: number | null;
    customDates?: string[] | null;
  }>;
  now?: Date;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function computeWorklogHours(
  startTime?: string | Date | null,
  endTime?: string | Date | null
): number {
  if (!startTime || !endTime) return 0;
  const start = new Date(startTime).getTime();
  const end = new Date(endTime).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return 0;
  return round2((end - start) / 3600000);
}

export function computeLeaveDays(leave: {
  startDate?: string | null;
  endDate?: string | null;
  isFractional?: boolean;
  fractionalDuration?: number | null;
  customDates?: string[] | null;
}): number {
  if (leave.isFractional) {
    return leave.fractionalDuration
      ? round2(Number(leave.fractionalDuration) / 8)
      : 0.5;
  }
  if (Array.isArray(leave.customDates) && leave.customDates.length > 0) {
    return leave.customDates.length;
  }
  if (!leave.startDate || !leave.endDate) return 0;
  const s = new Date(leave.startDate).getTime();
  const e = new Date(leave.endDate).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 0;
  return Math.floor((e - s) / 86400000) + 1;
}

export function computeUserSummaryMetrics(input: UserSummaryMetricsInput) {
  const now = input.now || new Date();
  const nowMs = now.getTime();

  // Projects
  const projects = input.projects || [];
  const activeProjects = projects.filter((p) => {
    const st = (p.status || '').toLowerCase();
    return st === 'active' || st === 'in_progress' || st === 'open';
  }).length;
  const completedProjects = projects.filter((p) => {
    const st = (p.status || '').toLowerCase();
    return st === 'completed' || st === 'closed' || st === 'signed_off';
  }).length;
  const leadCount = projects.filter((p) => !!p.isLead).length;

  // Tasks
  const tasks = input.tasks || [];
  const completedTasks = tasks.filter((t) => {
    const st = (t.status || '').toLowerCase();
    return st === 'completed' || st === 'done' || st === 'verified';
  }).length;
  const inProgressTasks = tasks.filter((t) => {
    const st = (t.status || '').toLowerCase();
    return st === 'in_progress' || st === 'in progress' || st === 'working';
  }).length;
  const overdueTasks = tasks.filter((t) => {
    const st = (t.status || '').toLowerCase();
    if (st === 'completed' || st === 'done' || st === 'verified') return false;
    if (!t.dueDate) return false;
    const dueMs = new Date(t.dueDate).getTime();
    return !Number.isNaN(dueMs) && dueMs < nowMs;
  }).length;
  const openTasks = Math.max(0, tasks.length - completedTasks - inProgressTasks);
  const completionRate =
    tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;

  // Worklogs
  let totalHours = 0;
  let approvedHours = 0;
  let pendingHours = 0;
  let rejectedCount = 0;
  const worklogItems = (input.worklogs || []).map((w) => {
    const hours = computeWorklogHours(w.startTime, w.endTime);
    const st = (w.status || '').toLowerCase();
    totalHours += hours;
    if (st === 'approved') approvedHours += hours;
    else if (st === 'pending' || st === 'requested' || st === 'open')
      pendingHours += hours;
    else if (st === 'rejected') rejectedCount++;

    return {
      id: w.id,
      date: w.startTime ? new Date(w.startTime).toISOString() : null,
      hours,
      status: w.status || 'open',
      description: w.description || '',
      projectName: w.projectName || null,
      taskName: w.taskName || null
    };
  });

  // Attendance
  const attendance = input.attendance || [];
  const lastCheckIn = attendance.find((a) => !!a.clockIn)?.date || null;

  // Leave
  let approvedCount = 0;
  let pendingCount = 0;
  let rejectedLeaveCount = 0;
  let totalApprovedDays = 0;
  const leaveItems = (input.leaves || []).map((l) => {
    const days = computeLeaveDays(l);
    const st = (l.status || '').toLowerCase();
    if (st === 'approved' || st === 'approved_by_manager') {
      approvedCount++;
      totalApprovedDays += days;
    } else if (st === 'rejected') {
      rejectedLeaveCount++;
    } else {
      pendingCount++;
    }
    return {
      id: l.id,
      type: l.leaveTypeName || l.type || 'Leave',
      startDate: l.startDate || null,
      endDate: l.endDate || null,
      status: l.status || 'pending',
      days
    };
  });

  return {
    projects: {
      total: projects.length,
      active: activeProjects,
      completed: completedProjects,
      leadCount,
      items: projects.slice(0, 15).map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status || 'active',
        dueDate: p.dueDate ? new Date(p.dueDate).toISOString() : null
      }))
    },
    tasks: {
      total: tasks.length,
      completed: completedTasks,
      inProgress: inProgressTasks,
      open: openTasks,
      overdue: overdueTasks,
      completionRate,
      items: tasks.slice(0, 20).map((t) => ({
        id: t.id,
        name: t.name,
        status: t.status || 'open',
        dueDate: t.dueDate ? new Date(t.dueDate).toISOString() : null,
        projectName: t.projectName || null
      }))
    },
    worklogs: {
      entryCount: worklogItems.length,
      totalHours: round2(totalHours),
      approvedHours: round2(approvedHours),
      pendingHours: round2(pendingHours),
      rejectedCount,
      items: worklogItems.slice(0, 20)
    },
    attendance: {
      daysLogged: attendance.length,
      lastCheckIn
    },
    leave: {
      approvedCount,
      pendingCount,
      rejectedCount: rejectedLeaveCount,
      totalApprovedDays: round2(totalApprovedDays),
      items: leaveItems.slice(0, 15)
    }
  };
}
