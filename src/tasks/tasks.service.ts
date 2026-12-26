import { Injectable, NotFoundException } from '@nestjs/common';
import { EffectivePermissionService } from 'src/permission/services/effective-permission.service';
import { ConflictException, BadRequestException} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isEmpty } from 'lodash';
import { UserEntity } from 'src/auth/entity/user.entity';
import { Project } from 'src/projects/entities/project.entity';
import { ProjectTimelineService } from 'src/projects/project-timeline.service';
import { TaskGroupProject } from 'src/task-groups/entities/task-group-project.entity';
import { TaskGroup } from 'src/task-groups/entities/task-group.entity';
import { TaskSuperProject } from 'src/task-super/entities/task-super-project.entity';
import { TaskSuper } from 'src/task-super/entities/task-super.entity';
import { Worklog } from 'src/worklog/entities/worklog.entity';
import { Repository } from 'typeorm';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { MarkCompleteTaskDto } from './dto/mark-complete-task.dto';
import { FirstVerifyTaskDto } from './dto/first-verify-task.dto';
import { SecondVerifyTaskDto } from './dto/second-verify-task.dto';
import { CompleteAllProjectTasksDto } from './dto/complete-all-project-tasks.dto';
import { Task } from './entities/task.entity';
import { In } from 'typeorm'; // Add this import
import { BulkUpdateTaskDto } from './dto/bulk-update-task.dto';


@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(Task) private taskRepository: Repository<Task>,
    @InjectRepository(UserEntity)
    private userRepository: Repository<UserEntity>,
    @InjectRepository(Project) private projectRepository: Repository<Project>,
    @InjectRepository(TaskGroup)
    private taskGroupRepository: Repository<TaskGroup>,
    @InjectRepository(TaskGroupProject)
    private taskGroupProjectRepository: Repository<TaskGroupProject>,
    @InjectRepository(TaskSuper)
    private taskSuperRepository: Repository<TaskSuper>,
    @InjectRepository(TaskSuperProject)
    private taskSuperProjectRepository: Repository<TaskSuperProject>,
    @InjectRepository(Worklog)
    private worklogRepository: Repository<Worklog>,
    private readonly projectTimelineService: ProjectTimelineService
  ) {}

  private async generateTaskCode(projectId: string): Promise<string> {
    const result = await this.taskRepository
      .createQueryBuilder('task')
      .select('MAX(CAST(task.tcode AS INTEGER))', 'max')
      .where('task.project = :projectId', { projectId })
      .andWhere("task.tcode ~ '^[0-9]+$'")
      .getRawOne();

    const maxCode = result && result.max ? parseInt(result.max, 10) : 0;
    const newCode = maxCode + 1;
    return newCode.toString();
  }

  // Helper method to create a project-specific TaskSuperProject
  private async createProjectTaskSuper(
    originalTaskSuper: TaskSuper, 
    projectId: string
  ): Promise<TaskSuperProject> {
    // Check if a project-specific TaskSuper already exists
    const existingTaskSuper = await this.taskSuperProjectRepository.findOne({
      where: {
        originalTaskSuperId: originalTaskSuper.id,
        projectId: projectId
      }
    });

    if (existingTaskSuper) {
      return existingTaskSuper;
    }

    // Create a new TaskSuperProject for this project
    const projectTaskSuper = this.taskSuperProjectRepository.create({
      name: originalTaskSuper.name,
      description: originalTaskSuper.description || '',
      rank: originalTaskSuper.rank,
      projectId: projectId,
      project: { id: projectId } as Project,
      originalTaskSuperId: originalTaskSuper.id
    });

    return await this.taskSuperProjectRepository.save(projectTaskSuper);
  }

  // Helper method to create a project-specific TaskGroupProject
  private async createProjectTaskGroup(
    originalTaskGroup: TaskGroup,
    projectTaskSuper: TaskSuperProject,
    projectId: string
  ): Promise<TaskGroupProject> {
    // Check if a project-specific TaskGroup already exists
    const existingTaskGroup = await this.taskGroupProjectRepository.findOne({
      where: {
        originalTaskGroupId: originalTaskGroup.id,
        projectId: projectId
      }
    });

    if (existingTaskGroup) {
      return existingTaskGroup;
    }

    // Create a new TaskGroupProject for this project
    const projectTaskGroup = this.taskGroupProjectRepository.create({
      name: originalTaskGroup.name,
      description: originalTaskGroup.description || '',
      rank: originalTaskGroup.rank,
      taskSuper: projectTaskSuper,
      taskSuperId: projectTaskSuper.id,
      projectId: projectId,
      project: { id: projectId } as Project,
      originalTaskGroupId: originalTaskGroup.id
    });

    return await this.taskGroupProjectRepository.save(projectTaskGroup);
  }

  async create(createTaskDto: CreateTaskDto): Promise<Task> {
  const { name, description, projectId, parentTaskId, groupId, dueDate, assineeId, taskType, rank, budgetedHours } = createTaskDto;
    // Check for existing task with the same name in the project
    const existingTask = await this.taskRepository.findOne({
      where: {
        name,
        project: { id: projectId },
      },
    });

    if (existingTask) {
      throw new ConflictException({
        message: `Task name "${name}" already exists in project`,
        errors: [{
          field: 'name',
          message: 'Task name must be unique within the project'
        }]
      });
    }

    // Get project with worklog settings
    const project = await this.projectRepository.findOne({ where: { id: projectId } });
    if (!project) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }

    let finalAssignees = assineeId ? await this.userRepository.find({ where: { id: In(assineeId) } }) : [];

    // If this is a subtask and project doesn't allow subtask worklog, inherit parent's assignees
    let parentTask = null;
    if (parentTaskId) {
      parentTask = await this.taskRepository.findOne({ 
        where: { id: parentTaskId },
        relations: ['assignees']
      });
      
      if (parentTask && !project.allowSubtaskWorklog) {
        // Auto-assign parent task assignees to subtask when subtask worklog is disabled
        const parentAssignees = parentTask.assignees || [];
        const combinedAssigneeIds = new Set([
          ...finalAssignees.map(a => a.id),
          ...parentAssignees.map(a => a.id)
        ]);
        finalAssignees = await this.userRepository.find({ 
          where: { id: In(Array.from(combinedAssigneeIds)) } 
        });
      }
    }

    // STRICT: Only accept TaskGroupProject (project-scoped), never template TaskGroup
    let groupProject = null;
    
    if (groupId) {
      // Only look for project-scoped TaskGroupProject
      groupProject = await this.taskGroupProjectRepository.findOne({
        where: { id: groupId },
        relations: ['taskSuper']
      });
      
      if (groupProject) {
        // Validate that the groupProject belongs to the same project
        if (groupProject.projectId !== projectId) {
          throw new BadRequestException(
            `Invalid groupId: TaskGroupProject belongs to different project. Expected: ${projectId}, Got: ${groupProject.projectId}`
          );
        }
      } else {
        // Check if someone mistakenly sent a template TaskGroup ID
        const templateGroup = await this.taskGroupRepository.findOne({
          where: { id: groupId }
        });
        
        if (templateGroup) {
          throw new BadRequestException(
            `Invalid groupId: Cannot use template TaskGroup ID directly. Please use the project-scoped TaskGroupProject ID. ` +
            `Fetch it using GET /projects/:projectId/task-groups-project`
          );
        } else {
          throw new NotFoundException(
            `TaskGroupProject with ID ${groupId} not found in project ${projectId}`
          );
        }
      }
    }

    // Create a new task instance
    const task = this.taskRepository.create({
      name,
      tcode: await this.generateTaskCode(projectId),
      description,
      dueDate: dueDate ? new Date(dueDate) : null,
      // group property doesn't exist on Task entity anymore
      groupProject, // This is the correct relationship
      project,
      parentTask,
      assignees: finalAssignees,
      taskType,
      rank: rank || 0,
      budgetedHours: budgetedHours || 0
    });

    // Save the task to the database
    const savedTask = await this.taskRepository.save(task);
    
    // Ensure project relation is loaded
    let taskWithProject = savedTask;
    if (!taskWithProject.project) {
      taskWithProject = await this.taskRepository.findOne({
        where: { id: savedTask.id },
        relations: ['project']
      });
    }
    
    // Log task addition in project timeline
    await this.projectTimelineService.log({
      projectId: taskWithProject.project.id,
      userId: null,
      action: 'task_added',
      details: `Task '${name}' added to project.`
    });
    
    return savedTask;
  }
  async addBulk(importTaskDto: any): Promise<any> {
    const { project, tasks } = importTaskDto;
    const projectEntity = await this.projectRepository.findOne({
      where: { id: project }
    });

    if (!projectEntity) {
      throw new NotFoundException(`Project with ID ${project} not found`);
    }

    // Map to track original group ID to project-specific group
    const projectTaskGroupMap = new Map<string, TaskGroupProject>();
    const savedTasks = [];
    
    for (const taskGroupId of tasks) {
        // Get the original TaskGroup with its TaskSuper
        const originalTaskGroup = await this.taskGroupRepository.findOne({
          where: { id: taskGroupId },
          relations: [
            'taskSuper',
            'tasktemplate',
            'tasktemplate.parentTask',
            'tasktemplate.subTasks'
          ]
        });

        if (!originalTaskGroup) {
          throw new NotFoundException(
            `Task Group with ID ${taskGroupId} not found`
          );
        }

        // Create project-specific copies of TaskSuper and TaskGroup in separate tables
        let projectTaskSuper: TaskSuperProject;
        if (originalTaskGroup.taskSuper) {
          projectTaskSuper = await this.createProjectTaskSuper(
            originalTaskGroup.taskSuper,
            projectEntity.id
          );
        } else {
          // If no TaskSuper, create a default one for this project
          projectTaskSuper = await this.taskSuperProjectRepository.save(
            this.taskSuperProjectRepository.create({
              name: `Project ${projectEntity.name} TaskSuper`,
              description: `Auto-generated TaskSuper for project ${projectEntity.id}`,
              rank: 1,
              projectId: projectEntity.id,
              project: projectEntity,
              originalTaskSuperId: null
            })
          );
        }

        // Create a project-specific TaskGroup in the separate table
        const projectTaskGroup = await this.createProjectTaskGroup(
          originalTaskGroup,
          projectTaskSuper,
          projectEntity.id
        );

        // Store the mapping from original to project-specific TaskGroup
        projectTaskGroupMap.set(originalTaskGroup.id, projectTaskGroup);

        if (originalTaskGroup.tasktemplate) {
          // Filter parent tasks (those without a parent)
          const parentTemplates = originalTaskGroup.tasktemplate.filter(
            (template) => template.parentTask === null
          );

          const groupTasks = [];
          for (const template of parentTemplates) {
              const existingTask = await this.taskRepository.findOne({
                where: {
                  name: template.name,
                  project: projectEntity
                }
              });
              
              if (existingTask) {
                continue; // Skip existing tasks
              }

              // Create parent task
              const newTask = await this.taskRepository.save(
                this.taskRepository.create({
                  name: template.name,
                  tcode: await this.generateTaskCode(project),
                  description: template.description,
                  taskType: template.taskType,
                  project: projectEntity,
                  parentTask: null, // This is a parent task
                  groupProject: projectTaskGroup, // Use the project-specific TaskGroup
                  rank: template.rank,
                  budgetedHours: template.budgetedHours
                })
              );

              // Process subtasks
              if (template.subTasks && template.subTasks.length > 0) {
                for (const subTaskTemplate of template.subTasks) {
                    const existingSubTask = await this.taskRepository.findOne({
                      where: {
                        name: subTaskTemplate.name,
                        project: projectEntity
                      }
                    });
                    
                    if (existingSubTask) {
                      continue; // Skip existing subtasks
                    }

                    // Create subtask
                    const subTask = this.taskRepository.create({
                      name: subTaskTemplate.name,
                      tcode: await this.generateTaskCode(project),
                      description: subTaskTemplate.description,
                      taskType: subTaskTemplate.taskType,
                      project: projectEntity,
                      parentTask: newTask, // Link to the parent task
                      groupProject: projectTaskGroup, // Use the project-specific TaskGroup
                      rank: subTaskTemplate.rank,
                      budgetedHours: subTaskTemplate.budgetedHours
                    });
                    
                    await this.taskRepository.save(subTask);
                }
              }
              groupTasks.push(newTask);
          }
          savedTasks.push(groupTasks);
        } else {
            savedTasks.push([]);
        }
    }

    return {
      project,
      tasks: savedTasks,
      message: 'Successfully added tasks to project'
    };
  }

  async addBulkList(importTaskTemplateDto: any): Promise<any> {
    const { project, tasks, tasklist = [] } = importTaskTemplateDto;
  
    // Validate project exists
    const projectEntity = await this.projectRepository.findOne({
      where: { id: project }
    });
    if (!projectEntity) {
      throw new NotFoundException(`Project with ID ${project} not found`);
    }
  
    // Validate task groups (tasks field contains task group IDs)
    const originalTaskGroups = await this.taskGroupRepository.find({
      where: { id: In(tasks) }, // Use In operator for array of IDs
      relations: ['taskSuper', 'tasktemplate', 'tasktemplate.parentTask', 'tasktemplate.subTasks']
    });
  
    if (!originalTaskGroups.length) {
      throw new NotFoundException(`No valid task groups found for IDs: ${tasks}`);
    }

    // Map to track original group ID to project-specific group
    const projectTaskGroupMap = new Map<string, TaskGroupProject>();
    const projectTaskSuperMap = new Map<string, TaskSuperProject>();
    
    // Create project-specific TaskSuper and TaskGroup entities in separate tables
    for (const originalGroup of originalTaskGroups) {
      // Create project-specific copy of TaskSuper if it exists
      let projectTaskSuper: TaskSuperProject;
      if (originalGroup.taskSuper) {
        // Check if we've already created a copy for this TaskSuper
        if (projectTaskSuperMap.has(originalGroup.taskSuper.id)) {
          projectTaskSuper = projectTaskSuperMap.get(originalGroup.taskSuper.id);
        } else {
          projectTaskSuper = await this.createProjectTaskSuper(
            originalGroup.taskSuper,
            projectEntity.id
          );
          projectTaskSuperMap.set(originalGroup.taskSuper.id, projectTaskSuper);
        }
      } else {
        // If no TaskSuper, create a default one for this project
        projectTaskSuper = await this.taskSuperProjectRepository.save(
          this.taskSuperProjectRepository.create({
            name: `Project ${projectEntity.name} TaskSuper`,
            description: `Auto-generated TaskSuper for project ${projectEntity.id}`,
            rank: 1,
            projectId: projectEntity.id,
            project: projectEntity,
            originalTaskSuperId: null
          })
        );
      }

      // Create a project-specific TaskGroup in the separate table
      const projectTaskGroup = await this.createProjectTaskGroup(
        originalGroup,
        projectTaskSuper,
        projectEntity.id
      );

      // Store the mapping from original to project-specific TaskGroup
      projectTaskGroupMap.set(originalGroup.id, projectTaskGroup);
    }
  
    // Parse tasklist to extract individual template IDs and determine explicit selections
    // Frontend sends compound IDs like "parentId-childId" for children and simple IDs for standalone/parents
    const parseTaskList = (tasklist: string[]): { 
      individualTemplateIds: string[], 
      explicitParents: Set<string>, 
      explicitChildren: Set<string>,
      compoundSelections: Map<string, string[]> // parentId -> [childId1, childId2, ...]
    } => {
      const templateIds = new Set<string>();
      const explicitParents = new Set<string>();
      const explicitChildren = new Set<string>();
      const compoundSelections = new Map<string, string[]>();
      
      tasklist.forEach(item => {
        // UUID format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx (8-4-4-4-12 characters)
        // Compound format: parentUUID-childUUID
        // We need to split at the correct position - after the first complete UUID
        const uuidPattern = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
        const match = item.match(uuidPattern);
        
        if (match) {
          // This is a compound ID: parentId-childId
          const [, parentId, childId] = match;
          templateIds.add(parentId);
          templateIds.add(childId);
          explicitChildren.add(childId);
          
          // Track compound selections
          if (!compoundSelections.has(parentId)) {
            compoundSelections.set(parentId, []);
          }
          compoundSelections.get(parentId)!.push(childId);
        } else {
          // This is a simple template ID (explicitly selected parent or standalone)
          templateIds.add(item);
          explicitParents.add(item);
        }
      });
      
      return { 
        individualTemplateIds: Array.from(templateIds), 
        explicitParents, 
        explicitChildren,
        compoundSelections
      };
    };
    
    const { individualTemplateIds, explicitParents, explicitChildren, compoundSelections } = parseTaskList(tasklist);
    
    // Debug logging
    console.log('=== Debug Task List Parsing ===');
    console.log('Original tasklist:', tasklist);
    console.log('Individual template IDs:', individualTemplateIds);
    console.log('Explicit parents:', Array.from(explicitParents));
    console.log('Explicit children:', Array.from(explicitChildren));
    console.log('Compound selections:', Object.fromEntries(compoundSelections));
    
    // Filter task templates based on parsed template IDs
    const templatesToProcess = originalTaskGroups
      .flatMap(group => group.tasktemplate || [])
      .filter(template => individualTemplateIds.includes(template.id));
  
    if (!templatesToProcess.length) {
      throw new NotFoundException(`No matching task templates found for IDs: ${individualTemplateIds}`);
    }

    // Separate parent and child templates
    // Include parents that are explicitly selected OR part of compound selections
    const parentTemplates = templatesToProcess.filter(t => 
      !t.parentTask && (explicitParents.has(t.id) || compoundSelections.has(t.id))
    );
    const childTemplates = templatesToProcess.filter(t => t.parentTask);
    
    // Debug logging
    console.log('=== Debug Template Processing ===');
    console.log('Templates to process:', templatesToProcess.map(t => ({ id: t.id, name: t.name, taskType: t.taskType, hasParent: !!t.parentTask })));
    console.log('Parent templates:', parentTemplates.map(t => ({ id: t.id, name: t.name })));
    console.log('Child templates:', childTemplates.map(t => ({ id: t.id, name: t.name, parentId: t.parentTask?.id })));
    
    // Create a map to track created parent tasks and template ID to original group ID
    const createdParentTasks = new Map();
    const templateToGroupMap = new Map<string, string>();
    const allSuccessfulTasks = [];
    
    // Build a map of template ID to original group ID for lookup
    originalTaskGroups.forEach(group => {
      if (group.tasktemplate) {
        group.tasktemplate.forEach(template => {
          templateToGroupMap.set(template.id, group.id);
        });
      }
    });
  
    // Process parent templates first
    for (const template of parentTemplates) {
      // Check if task already exists in project
      const existingTask = await this.taskRepository.findOne({
        where: {
          name: template.name,
          project: projectEntity
        }
      });

      if (existingTask) {
        createdParentTasks.set(template.id, existingTask);
        continue; // Skip existing tasks
      }

      // Find the original group for this template
      const originalGroupId = templateToGroupMap.get(template.id);
      if (!originalGroupId) {
        console.warn(`Could not find original group for template ${template.id}`);
        continue;
      }
      
      // Use the project-specific TaskGroup
      const projectTaskGroup = projectTaskGroupMap.get(originalGroupId);
      if (!projectTaskGroup) {
        console.warn(`Could not find project-specific group for original group ${originalGroupId}`);
        continue;
      }

      // Create new parent task from template
      const newTask = this.taskRepository.create({
        name: template.name,
        tcode: await this.generateTaskCode(project),
        description: template.description || '',
        taskType: template.taskType,
        project: projectEntity,
        status: 'open',
        groupProject: projectTaskGroup, // Use project-specific TaskGroup from separate table
        assignees: [],
        parentTask: null,
        rank: template.rank || 0,
        budgetedHours: template.budgetedHours || 0
      });

      const savedTask = await this.taskRepository.save(newTask);
      createdParentTasks.set(template.id, savedTask);
      allSuccessfulTasks.push(savedTask);
    }

    // Process child templates - only if parent wasn't explicitly selected
    const createdChildTasks = new Set<string>();
    
    for (const template of childTemplates) {
      // Skip children that are part of compound selections - they'll be handled by parent processing
      const isPartOfCompoundSelection = Array.from(compoundSelections.values())
        .flat()
        .includes(template.id);
      
      if (isPartOfCompoundSelection) {
        createdChildTasks.add(template.id);
        continue; // Skip this child as it will be handled by parent processing
      }

      // Check if task already exists in project
      const existingTask = await this.taskRepository.findOne({
        where: {
          name: template.name,
          project: projectEntity
        }
      });

      if (existingTask) {
        continue; // Skip existing tasks
      }

      // Find parent task - either from created tasks or existing in project
      let parentTask = createdParentTasks.get(template.parentTask.id);
      
      if (!parentTask) {
        // Look for existing parent task in project
        parentTask = await this.taskRepository.findOne({
          where: {
            name: template.parentTask.name,
            project: projectEntity,
            taskType: 'story'
          }
        });
      }

      // If parent still doesn't exist, create it first
      if (!parentTask) {
        const parentTemplate = template.parentTask;
        const originalGroupId = templateToGroupMap.get(parentTemplate.id);
        if (!originalGroupId) {
          console.warn(`Could not find original group for parent template ${parentTemplate.id}`);
          continue;
        }
        
        // Use the project-specific TaskGroup
        const projectTaskGroup = projectTaskGroupMap.get(originalGroupId);
        if (!projectTaskGroup) {
          console.warn(`Could not find project-specific group for original group ${originalGroupId}`);
          continue;
        }

        const newParentTask = this.taskRepository.create({
          name: parentTemplate.name,
          tcode: await this.generateTaskCode(project),
          description: parentTemplate.description || '',
          taskType: parentTemplate.taskType,
          project: projectEntity,
          status: 'open',
          groupProject: projectTaskGroup, // Use project-specific TaskGroup from separate table
          assignees: [],
          parentTask: null,
          rank: parentTemplate.rank || 0,
          budgetedHours: parentTemplate.budgetedHours || 0
        });

        parentTask = await this.taskRepository.save(newParentTask);
        createdParentTasks.set(parentTemplate.id, parentTask);
        allSuccessfulTasks.push(parentTask);
      }

      // Find the original group for this template
      const originalGroupId = templateToGroupMap.get(template.id);
      if (!originalGroupId) {
        console.warn(`Could not find original group for template ${template.id}`);
        continue;
      }
      
      // Use the project-specific TaskGroup
      const projectTaskGroup = projectTaskGroupMap.get(originalGroupId);
      if (!projectTaskGroup) {
        console.warn(`Could not find project-specific group for original group ${originalGroupId}`);
        continue;
      }

      // Create new child task from template
      const newTask = this.taskRepository.create({
        name: template.name,
        tcode: await this.generateTaskCode(project),
        description: template.description || '',
        taskType: template.taskType,
        project: projectEntity,
        status: 'open',
        groupProject: projectTaskGroup, // Use project-specific TaskGroup from separate table
        assignees: !projectEntity.allowSubtaskWorklog ? parentTask.assignees || [] : [],
        parentTask: parentTask,
        rank: template.rank || 0,
        budgetedHours: template.budgetedHours || 0
      });

      const savedTask = await this.taskRepository.save(newTask);
      createdChildTasks.add(template.id);
      allSuccessfulTasks.push(savedTask);
    }

    // Now process subtasks for explicitly selected parent tasks
    for (const parentTemplate of parentTemplates) {
      const parentTask = createdParentTasks.get(parentTemplate.id);
      if (!parentTask) continue;

      // Get all subtasks for this parent from the template
      const parentTemplateWithSubtasks = originalTaskGroups
        .flatMap(group => group.tasktemplate || [])
        .find(t => t.id === parentTemplate.id);

      if (parentTemplateWithSubtasks && parentTemplateWithSubtasks.subTasks) {
        for (const subTaskTemplate of parentTemplateWithSubtasks.subTasks) {
          // Check if this subtask was explicitly selected via compound selection
          const parentCompoundChildren = compoundSelections.get(parentTemplate.id) || [];
          const wasExplicitlySelected = explicitChildren.has(subTaskTemplate.id) && 
                                       parentCompoundChildren.includes(subTaskTemplate.id);
          
          // Only process if it was explicitly selected as part of a compound selection
          if (!wasExplicitlySelected) {
            continue;
          }

          // Check if subtask already exists
          const existingSubTask = await this.taskRepository.findOne({
            where: {
              name: subTaskTemplate.name,
              project: projectEntity,
              parentTask: parentTask
            }
          });

          if (existingSubTask) {
            continue; // Skip existing subtasks
          }

          // Find the original group for this subtask template
          let originalGroupId = templateToGroupMap.get(subTaskTemplate.id);
          
          // If not found, try to use the parent's group
          if (!originalGroupId) {
            originalGroupId = templateToGroupMap.get(parentTemplate.id);
          }

          if (!originalGroupId) {
            console.warn(`Could not find original group for subtask template ${subTaskTemplate.id}`);
            continue;
          }
          
          // Use the project-specific TaskGroup
          const projectTaskGroup = projectTaskGroupMap.get(originalGroupId);
          if (!projectTaskGroup) {
            console.warn(`Could not find project-specific group for original group ${originalGroupId}`);
            continue;
          }

          // Create subtask
          const newSubTask = this.taskRepository.create({
            name: subTaskTemplate.name,
            tcode: await this.generateTaskCode(project),
            description: subTaskTemplate.description || '',
            taskType: subTaskTemplate.taskType,
            project: projectEntity,
            status: 'open',
            groupProject: projectTaskGroup, // Use project-specific TaskGroup from separate table
            assignees: !projectEntity.allowSubtaskWorklog ? parentTask.assignees || [] : [],
            parentTask: parentTask,
            rank: subTaskTemplate.rank || 0,
            budgetedHours: subTaskTemplate.budgetedHours || 0
          });

          const savedSubTask = await this.taskRepository.save(newSubTask);
          allSuccessfulTasks.push(savedSubTask);
        }
      }
    }
  
    return {
      project: projectEntity.id,
      tasks: allSuccessfulTasks,
      message: `Successfully added ${allSuccessfulTasks.length} tasks to project from ${templatesToProcess.length} templates`
    };
  }

  findAll(status?: 'open' | 'in_progress' | 'done', workingYearId?: string) {
    const where: any = status ? { status } : {};
    if (workingYearId && workingYearId !== 'all') {
      where.project = { workingYearId };
    }
    return this.taskRepository.find({
      where,
      relations: [
        'worklogs', 
        'project', 
        'assignees', 
        // 'group', // Removed non-existent relation
        'groupProject',
        'groupProject.taskSuper',
        'subTasks',
        'subTasks.assignees',
        // 'subTasks.group', // Removed non-existent relation
        'subTasks.groupProject',
        'parentTask',
        'parentTask.assignees',
        // 'parentTask.group', // Removed non-existent relation
        'parentTask.groupProject'
      ]
    });
  }

  private sanitizeUser(user: any) {
    if (!user || typeof user !== 'object') return user;
    const {
      password,
      salt,
      token,
      tokenValidityDate,
      twoFASecret,
      twoFAThrottleTime,
      ...safe
    } = user;
    return safe;
  }

  private sanitizeTask(task: any) {
    if (!task || typeof task !== 'object') return task;
    if (Array.isArray(task.assignees)) {
      task.assignees = task.assignees.map((u: any) => this.sanitizeUser(u));
    }
    if (Array.isArray(task.subTasks)) {
      task.subTasks = task.subTasks.map((st: any) => this.sanitizeTask(st));
    }
    if (task.parentTask) {
      task.parentTask = this.sanitizeTask(task.parentTask);
    }
    return task;
  }

  async findOne(id: string): Promise<Task> {
    const task = await this.taskRepository.findOne({
      where: { id },
      relations: [
        // 'group', // Removed non-existent relation
        'assignees',
        'groupProject',
        'groupProject.taskSuper'
      ]
    });
    if (!task) {
      throw new NotFoundException(`Task with ID ${id} not found`);
    }
    return this.sanitizeTask(task);
  }
  
  async findOneByProjectId(id: string) {
    // Fetch all tasks for the project with complete relations
    const allTasks = await this.taskRepository.find({
      where: { project: { id: id } },
      relations: [
        'assignees',
        'groupProject',
        'groupProject.taskSuper',
        'project', 
        'parentTask',
        'parentTask.assignees',
        'parentTask.groupProject',
        'parentTask.groupProject.taskSuper'
      ]
    });
    
    if (!allTasks || allTasks.length === 0) {
      return []; // Return empty array if no tasks found
    }

    // Separate parent tasks (story type without parent) and standalone tasks
    const parentTasks = allTasks.filter(task => 
      task.taskType === 'story' && !task.parentTask
    );
    
    // Standalone subtasks (task type without parent) - these should be shown at top level
    const standaloneSubtasks = allTasks.filter(task => 
      task.taskType === 'task' && !task.parentTask
    );
    
    const subTasksMap = new Map<string, any[]>();
    
    // Group subtasks by their parent task ID (for tasks that HAVE a parent)
    allTasks.forEach(task => {
      if (task.taskType === 'task' && task.parentTask) {
        const parentId = task.parentTask.id;
        if (!subTasksMap.has(parentId)) {
          subTasksMap.set(parentId, []);
        }
        subTasksMap.get(parentId).push(task);
      }
    });

    // Attach subtasks to their parent tasks (includes ALL subtasks regardless of status)
    const tasksWithSubTasks = parentTasks.map(task => ({
      ...task,
      subTasks: subTasksMap.get(task.id) || []
    }));

    // Return both parent tasks (with nested subtasks) AND standalone subtasks
    return [...tasksWithSubTasks, ...standaloneSubtasks].map((t: any) =>
      this.sanitizeTask(t),
    );
  }
  async findOneByProjectIdAndTaskId(projectId: string, taskId: string) {
    const task = await this.taskRepository.findOne({
      where: { project: { id: projectId }, id: taskId },
      relations: [
        'assignees', 
        'groupProject',
        'groupProject.taskSuper',
        'subTasks',
        'subTasks.assignees',
        'subTasks.groupProject',
        'project', 
        'parentTask',
        'parentTask.assignees',
        'parentTask.groupProject'
      ]
    });
    if (!task) {
      throw new NotFoundException(
        `Task with project ID ${projectId} and task ID ${taskId} not found`
      );
    }
    return this.sanitizeTask(task);
  }

  async findTasksByProjectIdAndUserId(projectId: string, userId: string) {
    // Check if the project exists
    const project = await this.projectRepository.findOne({
      where: { id: projectId }
    });
    
    if (!project) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }

    // Check if user exists
    const user = await this.userRepository.findOne({
      where: { id: userId }
    });
    
    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }
    
    // We need to query differently for many-to-many relationships
    // First, get all tasks for the project with status 'open' or 'in_progress'
    const allProjectTasks = await this.taskRepository.find({
      where: { 
        project: { id: projectId },
        status: In(['open', 'in_progress'])
      },
      relations: [
        'assignees', 
        'groupProject',
        'groupProject.taskSuper',
        'project', 
        'parentTask'
      ]
    });
    
    // Then filter for tasks assigned to the user
    const tasks = allProjectTasks.filter(task => 
      task.assignees && 
      task.assignees.some(assignee => assignee.id === userId)
    );

    // Process tasks based on project's allowSubtaskWorklog setting
    const processedTasks = [];
    
    // If subtask worklog is allowed
    if (project.allowSubtaskWorklog) {
      // Show only subtasks and parent tasks that don't have subtasks
      for (const task of tasks) {
        // Include subtasks (taskType === 'task')
        if (task.taskType === 'task') {
          processedTasks.push(task);
        }
        // Include parent tasks (taskType === 'story') only if they don't have subtasks
        else if (task.taskType === 'story') {
          // Check if this parent task has any subtasks
          const hasSubtasks = await this.taskRepository.count({
            where: { 
              parentTask: { id: task.id },
              project: { id: projectId }
            }
          });
          
          // Only include if no subtasks exist
          if (hasSubtasks === 0) {
            processedTasks.push(task);
          }
        }
      }
      return processedTasks;
    } else {
      // If subtask worklog is not allowed, only include story tasks
      // and include subtasks with their parent tasks for reference
      
      // First, gather all story tasks assigned to the user
      const storyTasks = tasks.filter(task => task.taskType === 'story');
      
      // For each story task, find its subtasks (also assigned to the user)
      for (const storyTask of storyTasks) {
        // Get all subtasks of this story with status 'open' or 'in_progress'
        const allSubTasks = await this.taskRepository.find({
          where: { 
            parentTask: { id: storyTask.id },
            project: { id: projectId },
            status: In(['open', 'in_progress'])
          },
          relations: ['assignees', 'groupProject', 'groupProject.taskSuper', 'project']
        });
        
        // Filter for subtasks assigned to the user
        const userSubTasks = allSubTasks.filter(task => 
          task.assignees && 
          task.assignees.some(assignee => assignee.id === userId)
        );
        
        processedTasks.push({
          ...storyTask,
          subTasks: userSubTasks
        });
      }
      
      return processedTasks;
    }
  }

  // async findUserTasksFromActiveProjects(userId: string) {
  //   // Check if user exists
  //   const user = await this.userRepository.findOne({
  //     where: { id: userId }
  //   });
    
  //   if (!user) {
  //     throw new NotFoundException(`User with ID ${userId} not found`);
  //   }

  //   // Get all tasks for the user from active projects
  //   const allTasks = await this.taskRepository.find({
  //     where: {
  //       project: { status: 'active' }
  //     },
  //     relations: [
  //       'assignees',
  //       'groupProject',
  //       'groupProject.taskSuper',
  //       'project',
  //       'parentTask',
  //       'parentTask.assignees',
  //       'parentTask.groupProject',
  //       'parentTask.groupProject.taskSuper',
  //       'subTasks',
  //       'subTasks.assignees'
  //     ]
  //   });

  //   // Filter tasks where the user is assigned
  //   const userTasks = allTasks.filter(task =>
  //     task.assignees &&
  //     task.assignees.some(assignee => assignee.id === userId)
  //   );

  //   // Collect parent task IDs from subtasks assigned to the user
  //   const parentTaskIds = new Set<string>();
  //   userTasks.forEach(task => {
  //     if (task.taskType === 'task' && task.parentTask) {
  //       parentTaskIds.add(task.parentTask.id);
  //     }
  //   });

  //   // Get parent tasks that aren't already in userTasks but have subtasks assigned to user
  //   const additionalParentTasks = allTasks.filter(task =>
  //     task.taskType === 'story' &&
  //     parentTaskIds.has(task.id) &&
  //     !userTasks.some(ut => ut.id === task.id)
  //   );

  //   // Combine user's directly assigned tasks with parent tasks
  //   const combinedTasks = [...userTasks, ...additionalParentTasks];

  //   // Process tasks to include subtasks for story tasks
  //   const processedTasks = await Promise.all(
  //     combinedTasks.map(async task => {
  //       if (task.taskType === 'story') {
  //         // Get all subtasks for this story
  //         const allSubTasks = await this.taskRepository.find({
  //           where: {
  //             parentTask: { id: task.id },
  //             project: { status: 'active' }
  //           },
  //           relations: ['assignees', 'groupProject', 'groupProject.taskSuper', 'project']
  //         });

  //         // Filter subtasks to only include those assigned to the user
  //         const userSubTasks = allSubTasks.filter(subtask =>
  //           subtask.assignees &&
  //           subtask.assignees.some(assignee => assignee.id === userId)
  //         );

  //         return {
  //           ...task,
  //           subTasks: userSubTasks // Only include subtasks assigned to the user
  //         };
  //       }
  //       return task;
  //     })
  //   );

  //   return processedTasks;
  // }

  async findUserTasksFromActiveProjects(userId: string) {
  // Check if user exists
  const user = await this.userRepository.findOne({ where: { id: userId } });
  if (!user) {
    throw new NotFoundException(`User with ID ${userId} not found`);
  }

  // Fetch only tasks assigned to the user from active projects
  const userTasks = await this.taskRepository
    .createQueryBuilder('task')
    .leftJoinAndSelect('task.assignees', 'assignee')
    .leftJoinAndSelect('task.project', 'project')
    .leftJoinAndSelect('task.groupProject', 'groupProject')
    .leftJoinAndSelect('groupProject.taskSuper', 'taskSuper')
    .leftJoinAndSelect('task.parentTask', 'parentTask')
    .where('project.status = :status', { status: 'active' })
    .andWhere('assignee.id = :userId', { userId })
    .getMany();

  // Get all parent task IDs from subtasks
  const parentTaskIds = userTasks
    .filter(task => task.taskType === 'task' && task.parentTask)
    .map(task => task.parentTask.id);

  // Fetch parent tasks that have subtasks assigned to the user
  let additionalParentTasks: Task[] = [];
  if (parentTaskIds.length > 0) {
    additionalParentTasks = await this.taskRepository
      .createQueryBuilder('task')
      .leftJoinAndSelect('task.project', 'project')
      .where('task.taskType = :type', { type: 'story' })
      .andWhere('task.id IN (:...ids)', { ids: parentTaskIds })
      .andWhere('project.status = :status', { status: 'active' })
      .getMany();
  }

  // Combine tasks and deduplicate by ID to prevent duplicate rows in the frontend
  const combinedTasksMap = new Map<string, Task>();
  [...userTasks, ...additionalParentTasks].forEach(t => combinedTasksMap.set(t.id, t));
  const combinedTasks = Array.from(combinedTasksMap.values());

  // Fetch all subtasks for these parent tasks in one go
  const storyTaskIds = combinedTasks.filter(t => t.taskType === 'story').map(t => t.id);
  let allSubTasks: Task[] = [];
  if (storyTaskIds.length > 0) {
    allSubTasks = await this.taskRepository
      .createQueryBuilder('task')
      .leftJoinAndSelect('task.assignees', 'assignee')
      .where('task.parentTask IN (:...ids)', { ids: storyTaskIds })
      .andWhere('assignee.id = :userId', { userId })
      .getMany();
  }

  // Attach subtasks to their parent
  const subTasksMap = new Map<string, Task[]>();
  allSubTasks.forEach(subtask => {
    const parentId = subtask.parentTask?.id;
    if (parentId) {
      if (!subTasksMap.has(parentId)) subTasksMap.set(parentId, []);
      subTasksMap.get(parentId)!.push(subtask);
    }
  });

  const processedTasks = combinedTasks.map(task => {
    if (task.taskType === 'story') {
      return { ...task, subTasks: subTasksMap.get(task.id) || [] };
    }
    return task;
  });

  return processedTasks;
}

  async update(id: string, updateTaskDto: UpdateTaskDto, user?: UserEntity): Promise<Task> {
    const task = await this.findOne(id); // Ensures task exists

    if (user) {
      const effectiveAttributes =
        await EffectivePermissionService.loadEffectiveAttributesForUser(
          this.taskRepository.manager,
          user
        );
      EffectivePermissionService.assertCanEditRecord({
        user,
        moduleKey: 'tasks',
        record: task as any,
        payload: updateTaskDto as any,
        effectiveAttributes
      });
    }

    // Update properties if provided
    task.name = updateTaskDto.name ?? task.name;
    task.status = updateTaskDto.status ?? task.status;
    task.description = updateTaskDto.description ?? task.description;
    task.dueDate = updateTaskDto.dueDate ?? task.dueDate;
    task.first = updateTaskDto.first !== undefined ? updateTaskDto.first : task.first;
    task.last = updateTaskDto.last !== undefined ? updateTaskDto.last : task.last;
    task.rank = updateTaskDto.rank !== undefined ? updateTaskDto.rank : task.rank;
    task.budgetedHours = updateTaskDto.budgetedHours !== undefined ? updateTaskDto.budgetedHours : task.budgetedHours;
    
    // Update task group if provided - ONLY accept TaskGroupProject (project-scoped)
    if (updateTaskDto.groupId) {
      // Strictly check for project-specific TaskGroupProject ONLY
      // Template TaskGroup IDs should NEVER be assigned to tasks
      const groupProject = await this.taskGroupProjectRepository.findOne({
        where: { id: updateTaskDto.groupId },
        relations: ['taskSuper']
      });
      
      if (groupProject) {
        // Ensure the task's project matches the groupProject's project
        if (task.project?.id !== groupProject.projectId) {
          throw new BadRequestException(
            `Cannot assign TaskGroup from different project. Task project: ${task.project?.id}, TaskGroup project: ${groupProject.projectId}`
          );
        }
        task.groupProject = groupProject;
      } else {
        // Check if someone mistakenly sent a template TaskGroup ID
        const templateGroup = await this.taskGroupRepository.findOne({
          where: { id: updateTaskDto.groupId }
        });
        
        if (templateGroup) {
          throw new BadRequestException(
            `Invalid groupId: Cannot assign template TaskGroup directly to tasks. Please use the project-scoped TaskGroupProject ID instead. Fetch project groups using GET /projects/:projectId/task-groups-project.`
          );
        } else {
          throw new NotFoundException(
            `TaskGroupProject with ID ${updateTaskDto.groupId} not found`
          );
        }
      }
    }
    
    task.parentTask = updateTaskDto.parentTaskId
      ? await this.taskRepository.findOne({
          where: { id: updateTaskDto.parentTaskId }
        })
      : task.parentTask;
    task.taskType = updateTaskDto.taskType ?? task.taskType;
    
    // Track previous assignees for logging
    const prevAssigneeIds = (task.assignees || []).map(u => u.id);
    const newAssignees = updateTaskDto.assineeId
      ? await this.userRepository.findByIds(updateTaskDto.assineeId)
      : [];
    task.assignees = newAssignees;

    // Save updated task to the database
    const updatedTask = await this.taskRepository.save(task);

    // Log assignment changes in project timeline
    const added = (newAssignees || []).filter(u => !prevAssigneeIds.includes(u.id));
    const removed = (task.assignees || []).filter(u => !updateTaskDto.assineeId?.includes(u.id));
    // Ensure project relation is loaded
    let taskWithProject = task;
    if (!taskWithProject.project) {
      taskWithProject = await this.taskRepository.findOne({
        where: { id: task.id },
        relations: ['project']
      });
    }
    for (const user of added) {
      await this.projectTimelineService.log({
        projectId: taskWithProject.project.id,
        userId: user.id,
        action: 'task_assigned',
        details: `User '${user.name}' assigned to task '${taskWithProject.name}'.`
      });
    }
    for (const user of removed) {
      await this.projectTimelineService.log({
        projectId: taskWithProject.project.id,
        userId: user.id,
        action: 'task_unassigned',
        details: `User '${user.name}' unassigned from task '${taskWithProject.name}'.`
      });
    }
    return updatedTask;
  }


  async bulkUpdate(bulkUpdateTaskDto: BulkUpdateTaskDto): Promise<any> {
    const { taskIds, dueDate, assigneeIds } = bulkUpdateTaskDto;

    const tasks = await this.taskRepository.find({
      where: { id: In(taskIds) },
      relations: ['assignees'],
    });

    if (tasks.length !== taskIds.length) {
      throw new NotFoundException('One or more tasks not found');
    }

    const updatedTasks = await Promise.all(
      tasks.map(async (task) => {
        if (dueDate) {
          task.dueDate = new Date(dueDate);
        }
        if (assigneeIds) {
          task.assignees = await this.userRepository.find({
            where: { id: In(assigneeIds) },
          });
        }
        return this.taskRepository.save(task);
      })
    );

    return updatedTasks;
  }

  async remove(id: string): Promise<{ message: string; taskId: string; projectId?: string }> {
    const task = await this.taskRepository.findOne({
      where: { id },
      relations: ['project']
    });
    
    if (!task) {
      throw new NotFoundException(`Task with ID ${id} not found`);
    }
    
    const projectId = task.project?.id;
    const taskName = task.name;
    
    // Remove the task
    await this.taskRepository.remove(task);
    
    // Log task deletion in project timeline if project exists
    if (projectId) {
      await this.projectTimelineService.log({
        projectId: projectId,
        userId: null,
        action: 'task_deleted',
        details: `Task '${taskName}' was deleted from project.`
      });
    }
    
    return {
      message: 'Task deleted successfully',
      taskId: id,
      projectId: projectId
    };
  }

  async markTasksComplete(markCompleteTaskDto: MarkCompleteTaskDto): Promise<any> {
    const { taskIds, completedBy } = markCompleteTaskDto;

    // Verify user exists
    const user = await this.userRepository.findOne({ where: { id: completedBy } });
    if (!user) {
      throw new NotFoundException(`User with ID ${completedBy} not found`);
    }

    // Get all tasks with their relations including project settings
    const tasks = await this.taskRepository.find({
      where: { id: In(taskIds) },
      relations: ['worklogs', 'subTasks', 'parentTask', 'project'],
    });

    if (tasks.length !== taskIds.length) {
      throw new NotFoundException('One or more tasks not found');
    }

    const results = [];
    const errors = [];

    for (const task of tasks) {
      try {
        // Get project to check allowSubtaskWorklog setting
        const project = task.project;
        if (!project) {
          errors.push({
            taskId: task.id,
            taskName: task.name,
            error: 'Task has no associated project'
          });
          continue;
        }

        // Validation logic based on task type and project settings
        if (task.taskType === 'story') {
          // For story tasks (main tasks), always check if all subtasks are complete
          if (task.subTasks && task.subTasks.length > 0) {
            const incompleteSubtasks = task.subTasks.filter(subtask => subtask.status !== 'done');
            if (incompleteSubtasks.length > 0) {
              errors.push({
                taskId: task.id,
                taskName: task.name,
                error: `Cannot complete story: ${incompleteSubtasks.length} subtask(s) are not complete`,
                incompleteSubtasks: incompleteSubtasks.map(st => ({ id: st.id, name: st.name }))
              });
              continue;
            }
          }

          // For story tasks, always check worklog requirement
          const hasWorklogs = task.worklogs && task.worklogs.length > 0;
          if (!hasWorklogs) {
            errors.push({
              taskId: task.id,
              taskName: task.name,
              error: 'Story task must have worklogs to be marked complete'
            });
            continue;
          }
        } else if (task.taskType === 'task') {
          // For subtasks, validation depends on project allowSubtaskWorklog setting
          if (project.allowSubtaskWorklog) {
            // If project allows subtask worklog, subtask must have worklogs
            const hasWorklogs = task.worklogs && task.worklogs.length > 0;
            if (!hasWorklogs) {
              errors.push({
                taskId: task.id,
                taskName: task.name,
                error: 'Subtask must have worklogs to be marked complete (project allows subtask worklog)'
              });
              continue;
            }
          } else {
            // If project doesn't allow subtask worklog, just check if it's in progress
            // (indicating parent task has worklogs and work has been done)
            if (task.status !== 'in_progress') {
              errors.push({
                taskId: task.id,
                taskName: task.name,
                error: 'Subtask must be in progress to be marked complete'
              });
              continue;
            }
          }
        }

        // Additional check: ensure task is in progress (has been worked on)
        if (task.status !== 'in_progress') {
          // Auto-update to in_progress if has worklogs but not in progress status
          const hasWorklogs = task.worklogs && task.worklogs.length > 0;
          if (hasWorklogs) {
            task.status = 'in_progress';
          } else {
            errors.push({
              taskId: task.id,
              taskName: task.name,
              error: 'Task must be in progress (have worklogs) to be marked complete'
            });
            continue;
          }
        }

        // Mark task as complete
        task.status = 'done';
        task.completedBy = completedBy;
        task.completedAt = new Date();

        const savedTask = await this.taskRepository.save(task);

        // Log completion in project timeline
        await this.projectTimelineService.log({
          projectId: project.id,
          userId: completedBy,
          action: 'task_completed',
          details: `Task '${task.name}' marked as complete by ${user.name || user.username}.`
        });

        results.push({
          taskId: task.id,
          taskName: task.name,
          taskType: task.taskType,
          status: 'completed',
          completedBy: completedBy,
          completedAt: savedTask.completedAt,
          projectAllowsSubtaskWorklog: project.allowSubtaskWorklog
        });

      } catch (error) {
        errors.push({
          taskId: task.id,
          taskName: task.name,
          error: error.message || 'Unknown error occurred'
        });
      }
    }

    return {
      success: results,
      errors: errors,
      summary: {
        total: taskIds.length,
        completed: results.length,
        failed: errors.length
      },
      message: `${results.length} task(s) marked complete${errors.length > 0 ? `, ${errors.length} failed` : ''}`
    };
  }

  async completeAllProjectTasks(
    projectId: string,
    user: UserEntity,
    payload?: CompleteAllProjectTasksDto
  ): Promise<any> {
    const project = await this.projectRepository.findOne({ where: { id: projectId } });
    if (!project) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }

    const actor = await this.userRepository.findOne({ where: { id: user.id } });
    if (!actor) {
      throw new NotFoundException(`User with ID ${user.id} not found`);
    }

    const selectedTaskIds = Array.isArray(payload?.taskIds)
      ? Array.from(new Set(payload.taskIds.map((id) => String(id))))
      : [];

    let tasks: Task[] = [];
    if (selectedTaskIds.length > 0) {
      tasks = await this.taskRepository.find({
        where: {
          id: In(selectedTaskIds),
          project: { id: projectId }
        }
      });

      if (tasks.length !== selectedTaskIds.length) {
        const foundTaskIds = new Set(tasks.map((task) => String(task.id)));
        const missingTaskIds = selectedTaskIds.filter((id) => !foundTaskIds.has(id));
        throw new BadRequestException(
          `Some selected tasks do not belong to this project or were not found: ${missingTaskIds.join(', ')}`
        );
      }
    } else {
      tasks = await this.taskRepository.find({
        where: { project: { id: projectId } }
      });
    }

    if (!tasks.length) {
      return {
        success: [],
        summary: {
          total: 0,
          updated: 0,
          completed: 0,
          firstVerified: 0,
          secondVerified: 0,
          automatedDescriptionUpdated: 0
        },
        message: selectedTaskIds.length > 0
          ? 'No matching tasks found for the selected task IDs'
          : 'No tasks found for this project'
      };
    }

    const automatedNote = 'Completed by automated system.';
    const now = new Date();

    let completed = 0;
    let firstVerified = 0;
    let secondVerified = 0;
    let automatedDescriptionUpdated = 0;

    const updatedTasks: Task[] = [];

    for (const task of tasks) {
      let changed = false;

      const currentDescription = (task.description || '').trim();
      if (!currentDescription.toLowerCase().includes(automatedNote.toLowerCase())) {
        task.description = currentDescription
          ? `${currentDescription}\n\n${automatedNote}`
          : automatedNote;
        automatedDescriptionUpdated++;
        changed = true;
      }

      if (task.status !== 'done') {
        task.status = 'done';
        task.completedBy = actor.id;
        task.completedAt = now;
        completed++;
        changed = true;
      } else {
        if (!task.completedBy) {
          task.completedBy = actor.id;
          changed = true;
        }
        if (!task.completedAt) {
          task.completedAt = now;
          changed = true;
        }
      }

      if (!task.firstVerifiedBy) {
        task.firstVerifiedBy = actor.id;
        firstVerified++;
        changed = true;
      }
      if (!task.firstVerifiedAt) {
        task.firstVerifiedAt = now;
        changed = true;
      }

      if (!task.secondVerifiedBy) {
        task.secondVerifiedBy = actor.id;
        secondVerified++;
        changed = true;
      }
      if (!task.secondVerifiedAt) {
        task.secondVerifiedAt = now;
        changed = true;
      }

      if (changed) {
        updatedTasks.push(task);
      }
    }

    if (updatedTasks.length) {
      await this.taskRepository.save(updatedTasks);

      await this.projectTimelineService.log({
        projectId,
        userId: actor.id,
        action: 'tasks_completed_by_automation',
        details: `${updatedTasks.length} task(s) completed by automated system by ${actor.name || actor.username}.`
      });
    }

    return {
      success: updatedTasks.map((task) => ({
        taskId: task.id,
        taskName: task.name,
        status: task.status,
        completedBy: task.completedBy,
        firstVerifiedBy: task.firstVerifiedBy,
        secondVerifiedBy: task.secondVerifiedBy
      })),
      summary: {
        total: tasks.length,
        selected: selectedTaskIds.length || tasks.length,
        updated: updatedTasks.length,
        completed,
        firstVerified,
        secondVerified,
        automatedDescriptionUpdated
      },
      message: `${updatedTasks.length} task(s) updated by automated system`
    };
  }

  async firstVerifyTasks(firstVerifyTaskDto: FirstVerifyTaskDto): Promise<any> {
    const { taskIds, firstVerifiedBy } = firstVerifyTaskDto;

    // Verify user exists
    const user = await this.userRepository.findOne({ where: { id: firstVerifiedBy } });
    if (!user) {
      throw new NotFoundException(`User with ID ${firstVerifiedBy} not found`);
    }

    // Get all tasks with their relations
    const tasks = await this.taskRepository.find({
      where: { id: In(taskIds) },
      relations: ['project'],
    });

    if (tasks.length !== taskIds.length) {
      throw new NotFoundException('One or more tasks not found');
    }

    const results = [];
    const errors = [];

    for (const task of tasks) {
      try {
        // Get project for timeline logging
        const project = task.project;
        if (!project) {
          errors.push({
            taskId: task.id,
            taskName: task.name,
            error: 'Task has no associated project'
          });
          continue;
        }

        // Validation: Task must be completed to be verified
        if (task.status !== 'done') {
          errors.push({
            taskId: task.id,
            taskName: task.name,
            error: 'Task must be completed before it can be verified'
          });
          continue;
        }

        // Check if task is already first verified
        if (task.firstVerifiedBy) {
          errors.push({
            taskId: task.id,
            taskName: task.name,
            error: `Task already first verified by ${task.firstVerifiedBy}`
          });
          continue;
        }

        // Mark task as first verified
        task.firstVerifiedBy = firstVerifiedBy;
        task.firstVerifiedAt = new Date();

        const savedTask = await this.taskRepository.save(task);

        // Log first verification in project timeline
        await this.projectTimelineService.log({
          projectId: project.id,
          userId: firstVerifiedBy,
          action: 'task_first_verified',
          details: `Task '${task.name}' first verified by ${user.name || user.username}.`
        });

        results.push({
          taskId: task.id,
          taskName: task.name,
          taskType: task.taskType,
          status: 'first_verified',
          firstVerifiedBy: firstVerifiedBy,
          firstVerifiedAt: savedTask.firstVerifiedAt
        });

      } catch (error) {
        errors.push({
          taskId: task.id,
          taskName: task.name,
          error: error.message || 'Unknown error occurred'
        });
      }
    }

    return {
      success: results,
      errors: errors,
      summary: {
        total: taskIds.length,
        firstVerified: results.length,
        failed: errors.length
      },
      message: `${results.length} task(s) first verified${errors.length > 0 ? `, ${errors.length} failed` : ''}`
    };
  }

  async secondVerifyTasks(secondVerifyTaskDto: SecondVerifyTaskDto): Promise<any> {
    const { taskIds, secondVerifiedBy } = secondVerifyTaskDto;

    // Verify user exists
    const user = await this.userRepository.findOne({ where: { id: secondVerifiedBy } });
    if (!user) {
      throw new NotFoundException(`User with ID ${secondVerifiedBy} not found`);
    }

    // Get all tasks with their relations
    const tasks = await this.taskRepository.find({
      where: { id: In(taskIds) },
      relations: ['project'],
    });

    if (tasks.length !== taskIds.length) {
      throw new NotFoundException('One or more tasks not found');
    }

    const results = [];
    const errors = [];

    for (const task of tasks) {
      try {
        // Get project for timeline logging
        const project = task.project;
        if (!project) {
          errors.push({
            taskId: task.id,
            taskName: task.name,
            error: 'Task has no associated project'
          });
          continue;
        }

        // Validation: Task must be completed and first verified
        if (task.status !== 'done') {
          errors.push({
            taskId: task.id,
            taskName: task.name,
            error: 'Task must be completed before it can be second verified'
          });
          continue;
        }

        if (!task.firstVerifiedBy) {
          errors.push({
            taskId: task.id,
            taskName: task.name,
            error: 'Task must be first verified before second verification'
          });
          continue;
        }

        // Check if task is already second verified
        if (task.secondVerifiedBy) {
          errors.push({
            taskId: task.id,
            taskName: task.name,
            error: `Task already second verified by ${task.secondVerifiedBy}`
          });
          continue;
        }

        // Mark task as second verified
        task.secondVerifiedBy = secondVerifiedBy;
        task.secondVerifiedAt = new Date();

        const savedTask = await this.taskRepository.save(task);

        // Log second verification in project timeline
        await this.projectTimelineService.log({
          projectId: project.id,
          userId: secondVerifiedBy,
          action: 'task_second_verified',
          details: `Task '${task.name}' second verified by ${user.name || user.username}.`
        });

        results.push({
          taskId: task.id,
          taskName: task.name,
          taskType: task.taskType,
          status: 'second_verified',
          secondVerifiedBy: secondVerifiedBy,
          secondVerifiedAt: savedTask.secondVerifiedAt
        });

      } catch (error) {
        errors.push({
          taskId: task.id,
          taskName: task.name,
          error: error.message || 'Unknown error occurred'
        });
      }
    }

    return {
      success: results,
      errors: errors,
      summary: {
        total: taskIds.length,
        secondVerified: results.length,
        failed: errors.length
      },
      message: `${results.length} task(s) second verified${errors.length > 0 ? `, ${errors.length} failed` : ''}`
    };
  }
}
