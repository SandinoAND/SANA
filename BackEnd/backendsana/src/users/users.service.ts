import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Not, Repository } from 'typeorm';
import { SecurityLogService } from '../security-logs/security-log.service.js';
import { UserRole } from '../models/user-role.enum.js';
import { AssignedRoleDto } from './dto/assigned-role.dto.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import {
  UpdateUserStatusDto,
  type UserStatus,
} from './dto/update-user-status.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UpdateOwnProfileDto } from './dto/update-own-profile.dto.js';
import { Person, PersonState } from './entities/person.entity.js';
import { PersonRol } from './entities/person-rol.entity.js';
import { Psychologist } from './entities/psychologist.entity.js';
import { Rol } from './entities/rol.entity.js';
import { UserAccount } from './entities/user-account.entity.js';
import { normalizeVulnerabilities } from './vulnerabilities.js';
import type {
  OwnProfileResponse,
  UserResponse,
  UserRoleResponse,
} from './interfaces/user-response.interface.js';
import { ASSIGNABLE_ROLES } from './users.constants.js';
import { personVulnerabilitiesAad } from '../crypto/crypto.constants.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { EmailService } from '../email/email.service.js';
import { buildAccountCreatedEmail } from '../email/templates/index.js';

const STATE_TO_STATUS: Record<PersonState, UserResponse['status']> = {
  activo: 'active',
  inactivo: 'inactive',
  bloqueado: 'blocked',
  pendiente: 'pending',
};

const STATUS_TO_STATE: Record<UserStatus, PersonState> = {
  active: 'activo',
  inactive: 'inactivo',
};

const SELF_SERVICE_ROLES = new Set<string>([
  UserRole.Administrator,
  UserRole.Secretary,
  UserRole.Psychologist,
  UserRole.Marketing,
  UserRole.Requester,
]);

const CONSULTANT_PROFILE_FIELDS = new Set([
  'fullName',
  'phone',
  'birthdate',
  'gender',
  'residenceZone',
  'vulnerabilities',
]);

const EMPLOYEE_PROFILE_FIELDS = new Set(['fullName', 'phone']);

/**
 * Gets the defined fields from the DTO.
 * @param dto The DTO to extract fields from.
 * @returns An array of field names.
 */
function getDefinedDtoFields(dto: UpdateOwnProfileDto): string[] {
  return Object.entries(dto)
    .filter(([, value]) => value !== undefined)
    .map(([field]) => field);
}

/**
 * Service for users management.
 */
@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(Person)
    private readonly personRepository: Repository<Person>,
    @InjectRepository(PersonRol)
    private readonly personRolRepository: Repository<PersonRol>,
    @InjectRepository(Psychologist)
    private readonly psychologistRepository: Repository<Psychologist>,
    @InjectRepository(Rol)
    private readonly rolRepository: Repository<Rol>,
    private readonly dataSource: DataSource,
    private readonly securityLogService: SecurityLogService,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly crypto?: CryptoService,
  ) {}

  private readonly logger = new Logger(UsersService.name);

  /**
   * Gets the profile of the authenticated user.
   * @param personId The ID of the person whose profile to retrieve.
   * @param roles The roles of the authenticated user.
   * @returns A promise resolving to the user's profile.
   */
  async getOwnProfile(
    personId: number,
    roles: string[],
  ): Promise<OwnProfileResponse> {
    const isConsultant = this.isConsultantSelfService(roles);
    const person = await this.findByIdOrFail(personId);

    return this.toOwnProfileResponse(person, isConsultant);
  }

  /**
   * Updates the profile of the authenticated user.
   * @param personId The ID of the person whose profile to update.
   * @param roles The roles of the authenticated user.
   * @param dto The update data.
   * @returns A promise resolving to the updated user's profile.
   */
  async updateOwnProfile(
    personId: number,
    roles: string[],
    dto: UpdateOwnProfileDto,
  ): Promise<OwnProfileResponse> {
    const isConsultant = this.isConsultantSelfService(roles);
    const allowedFields = isConsultant
      ? CONSULTANT_PROFILE_FIELDS
      : EMPLOYEE_PROFILE_FIELDS;
    const submittedFields = getDefinedDtoFields(dto);

    this.validateOwnProfileUpdate(dto, allowedFields);

    return await this.persistOwnProfileUpdate(
      personId,
      isConsultant,
      dto,
      submittedFields,
    );
  }

  /**
   * Validates the profile update data.
   * @param dto The update data.
   * @param allowedFields Allowed fields for update.
   */
  private validateOwnProfileUpdate(
    dto: UpdateOwnProfileDto,
    allowedFields: Set<string>,
  ): void {
    const submittedFields = getDefinedDtoFields(dto);

    if (submittedFields.length === 0) {
      throw new BadRequestException({
        error: 'PROFILE_UPDATE_EMPTY',
        message: 'Debe enviar al menos un campo editable para actualizar',
      });
    }

    const forbiddenFields = submittedFields.filter(
      (field) => !allowedFields.has(field),
    );
    if (forbiddenFields.length > 0) {
      throw new ForbiddenException({
        error: 'PROFILE_FIELD_NOT_EDITABLE',
        message: 'Uno o más campos no se pueden actualizar desde el perfil',
        details: { fields: forbiddenFields },
      });
    }
  }

  /**
   * Persist own profile update.
   * @param personId The ID of the person whose profile to update.
   * @param isConsultant A boolean indicating if the person is a consultant.
   * @param dto The update data.
   * @param submittedFields Fields that were submitted for update.
   * @returns A promise resolving to the updated user's profile.
   */
  private persistOwnProfileUpdate(
    personId: number,
    isConsultant: boolean,
    dto: UpdateOwnProfileDto,
    submittedFields: string[],
  ): Promise<OwnProfileResponse> {
    return this.dataSource.transaction(async (manager) => {
      const person = await this.findByIdOrFail(personId, manager);

      this.applyOwnProfileUpdate(person, dto, isConsultant);
      person.perUpdateDate = new Date();
      const updated = await manager.save(person);

      this.logger.log(
        `Module:users, Function:updateOwnProfile, result-success: personId-${personId}, fieldsUpdated-[${submittedFields.join(',')}]`,
      );

      return this.toOwnProfileResponse(updated, isConsultant);
    });
  }

  /**
   * Apply own profile update.
   * @param person Person entity.
   * @param dto Update data.
   * @param isConsultant A boolean indicating if the person is a consultant.
   */
  private applyOwnProfileUpdate(
    person: Person,
    dto: UpdateOwnProfileDto,
    isConsultant: boolean,
  ): void {
    if (dto.fullName !== undefined) {
      const fullName = dto.fullName.trim();
      if (!fullName) {
        throw new BadRequestException({
          error: 'PROFILE_NAME_REQUIRED',
          message: 'El nombre no puede estar vacío',
        });
      }
      person.perName = fullName;
    }
    if (dto.phone !== undefined) person.perContactNumber = dto.phone;
    if (isConsultant) this.applyConsultantProfileUpdate(person, dto);
  }

  /**
   * Apply consultant profile update.
   * @param person Person entity.
   * @param dto Update data.
   */
  private applyConsultantProfileUpdate(
    person: Person,
    dto: UpdateOwnProfileDto,
  ): void {
    if (dto.birthdate !== undefined) person.perBirthdate = dto.birthdate;
    if (dto.gender !== undefined) person.perGender = dto.gender;
    if (dto.residenceZone !== undefined) {
      person.perResidenceZone = dto.residenceZone?.trim() || null;
    }
    if (dto.vulnerabilities !== undefined) {
      const vulnerabilities = this.normalizeVulnerabilities(
        dto.vulnerabilities,
      );
      person.perVulnerabilities = this.crypto
        ? this.crypto.encryptArray(
            vulnerabilities,
            personVulnerabilitiesAad(person.perId),
          )
        : vulnerabilities;
    }
  }

  /**
   * Normalize vulnerabilities array removing empty strings and null values.
   * @param vulnerabilities Array of vulnerabilities.
   * @returns Normalized array of vulnerabilities.
   */
  private normalizeVulnerabilities(
    vulnerabilities: string[] | null | undefined,
  ): string[] | null {
    return normalizeVulnerabilities(vulnerabilities);
  }

  /**
   * Checks if the authenticated user is a consultant and has self-service permissions.
   * @param roles The roles of the authenticated user.
   * @returns A promise resolving to a boolean indicating if the user has self-service permissions.
   */
  private isConsultantSelfService(roles: string[]): boolean {
    if (!roles.some((role) => SELF_SERVICE_ROLES.has(role))) {
      throw new ForbiddenException(
        'Account role is not authorized for profile access',
      );
    }

    return roles.includes(UserRole.Requester);
  }

  /**
   * Converts a person entity to an own profile response.
   * @param person The person entity.
   * @param isConsultant A boolean indicating if the person is a consultant.
   * @returns The own profile response.
   */
  private toOwnProfileResponse(
    person: Person,
    isConsultant: boolean,
  ): OwnProfileResponse {
    return {
      fullName: person.perName,
      cardType: person.perCardType,
      identityDocument: person.perIdentityDocument,
      email: person.perEmail,
      phone: person.perContactNumber,
      birthdate: person.perBirthdate,
      gender: person.perGender,
      residenceZone: isConsultant ? person.perResidenceZone : null,
      vulnerabilities: isConsultant
        ? this.crypto
          ? this.crypto.decryptArray(
              person.perVulnerabilities,
              personVulnerabilitiesAad(person.perId),
            )
          : person.perVulnerabilities
        : null,
      canEditConsultantFields: isConsultant,
    };
  }

  /**
   * Records the acceptance of terms and conditions for a user.
   * @param manager The entity manager for database operations.
   * @param personId The ID of the person for whom to record terms acceptance.
   * @param termsAccepted Whether the terms have been accepted.
   * @returns A promise resolving when the operation is complete.
   */
  private async recordTermsAcceptance(
    manager: EntityManager,
    personId: number,
    termsAccepted?: boolean,
  ): Promise<void> {
    if (!termsAccepted) return;

    const pdId = await manager.query<{ pd_id: number }[]>(
      `SELECT pd_id
       FROM policy_documents
       WHERE pd_type = 'data_treatment'
       ORDER BY pd_effective_from DESC
       LIMIT 1`,
    );
    if (!pdId[0]?.pd_id) return;

    await manager.query(
      `INSERT INTO policy_acceptance (per_id, pd_id)
       VALUES ($1, $2)
       ON CONFLICT (per_id, pd_id) WHERE dep_id IS NULL AND cn_id IS NULL AND app_id IS NULL DO NOTHING`,
      [personId, pdId[0].pd_id],
    );
  }

  /**
   * Creates a new user.
   * @param dto The user data.
   * @param createdByUserId The ID of the user who created the new user.
   * @returns The created user.
   */
  async create(
    dto: CreateUserDto,
    createdByUserId: number,
  ): Promise<UserResponse> {
    const email = dto.email.trim().toLowerCase();
    const actorPerson = await this.personRepository.findOneBy({
      perId: createdByUserId,
    });
    const matchesOwnEmail =
      actorPerson?.perEmail?.trim().toLowerCase() === email;
    const matchesOwnDocument =
      actorPerson?.perIdentityDocument != null &&
      String(actorPerson.perIdentityDocument).trim() ===
        dto.identityDocument.trim();

    if (matchesOwnEmail || matchesOwnDocument) {
      await this.securityLogService.logSelfRoleModificationBlocked({
        actorUserId: createdByUserId,
        action: 'create',
        requestedRoleIds: [dto.roleId],
      });
      throw new ForbiddenException({
        error: 'ADMIN_CANNOT_MODIFY_OWN_ROLES',
        message:
          'Un administrador no puede asignar ni modificar roles sobre su propia cuenta. Otro administrador debe realizar este cambio.',
      });
    }

    const role = await this.findAssignableRoleOrFail(dto.roleId);

    const user = await this.dataSource.transaction(async (manager) => {
      const existing = await manager
        .createQueryBuilder(Person, 'person')
        .where('lower(person.per_email) = :email', { email })
        .getOne();

      await this.checkDocument(manager, dto.identityDocument, existing?.perId);
      if (existing) {
        const hasClaimedAccount = await manager.exists(UserAccount, {
          where: { useId: existing.perId },
        });

        // Usuario con cuenta reclamada y bloqueado → re-habilitación.
        if (hasClaimedAccount && existing.perState === 'bloqueado') {
          return this.reactivateBlockedPerson(
            manager,
            existing,
            dto,
            role.rolId,
            createdByUserId,
            email,
          );
        }

        // Usuario con cuenta reclamada activa/inactiva → conflicto normal.
        if (hasClaimedAccount) {
          throw new ConflictException({
            error: 'EMAIL_ALREADY_REGISTERED',
            message: 'El correo ya esta registrado como usuario activo',
            details: { email },
          });
        }

        // Sin cuenta reclamada (pendiente) → promoción al sistema.
        return this.promotePendingPerson(
          manager,
          existing,
          dto,
          role.rolId,
          createdByUserId,
        );
      }

      const created = await manager.save(
        manager.create(Person, {
          perName: dto.fullName,
          perCardType: dto.cardType ?? 'CC',
          perIdentityDocument: dto.identityDocument,
          perEmail: email,
          perContactNumber: dto.phone,
          perBirthdate: dto.birthdate ?? null,
          perGender: dto.gender ?? null,
          perState: 'activo',
          perCreatedBy: createdByUserId,
          perCreatedAt: new Date(),
        }),
      );
      await this.replaceRoles(manager, created.perId, [
        { roleId: role.rolId, active: true },
      ]);
      await this.saveProfessionalData(
        manager,
        created.perId,
        dto.professionalData,
      );

      await this.recordTermsAcceptance(
        manager,
        created.perId,
        dto.termsAccepted,
      );
      this.logger.log(
        `Module:users, Function:create, result-success: personId-${created.perId}, email-${email}, roleId-${dto.roleId}, createdBy-${createdByUserId}`,
      );
      return this.toResponse(manager, created.perId);
    }).catch(mapDocumentConflict);

    const emailTemplate = buildAccountCreatedEmail({
      fullName: dto.fullName,
      email,
      roleName: role.rolDescription,
      loginUrl: 'https://fundacionhuellitas.vercel.app/',
    });

    await this.emailService?.enqueueEmail({
      to: email,
      subject: emailTemplate.subject,
      text: emailTemplate.text,
      html: emailTemplate.html,
    });

    return user;
  }

  private async checkDocument(manager: EntityManager, document: string, excludeId?: number) {
    const taken = await manager.exists(Person, {
      where: {
        perIdentityDocument: document.trim(),
        ...(excludeId === undefined ? {} : { perId: Not(excludeId) }),
      },
    });
    if (taken) throw documentConflict();
  }

  private applyPersonProfile(person: Person, dto: CreateUserDto): void {
    person.perName = dto.fullName;
    person.perCardType = dto.cardType ?? person.perCardType ?? 'CC';
    person.perIdentityDocument = dto.identityDocument;
    person.perContactNumber = dto.phone;
    if (dto.birthdate !== undefined) person.perBirthdate = dto.birthdate;
    if (dto.gender !== undefined) person.perGender = dto.gender;
    person.perState = 'activo';
    person.perUpdateDate = new Date();
  }

  private async reactivateBlockedPerson(
    manager: EntityManager,
    existing: Person,
    dto: CreateUserDto,
    roleId: number,
    createdByUserId: number,
    email: string,
  ): Promise<UserResponse> {
    this.applyPersonProfile(existing, dto);

    await this.recordTermsAcceptance(
      manager,
      existing.perId,
      dto.termsAccepted,
    );
    await manager.save(existing);
    await this.replaceRoles(manager, existing.perId, [{ roleId, active: true }]);
    await this.saveProfessionalData(
      manager,
      existing.perId,
      dto.professionalData,
    );
    await manager.query(
      `INSERT INTO security_access_log
         (use_id, security_access_log_section, security_access_log_message)
       VALUES ($1, 'User Management', $2)`,
      [
        createdByUserId,
        `Admin reactivated blocked person ${existing.perId} (email: ${email})`,
      ],
    );
    this.logger.log(
      `Module:users, Function:create, result-reactivated: personId-${existing.perId}, email-${email}, reactivatedBy-${createdByUserId}`,
    );
    return { ...(await this.toResponse(manager, existing.perId)), wasReactivated: true };
  }

  private async promotePendingPerson(
    manager: EntityManager,
    existing: Person,
    dto: CreateUserDto,
    roleId: number,
    createdByUserId: number,
  ): Promise<UserResponse> {
    this.applyPersonProfile(existing, dto);
    if (existing.perCreatedBy == null) {
      existing.perCreatedBy = createdByUserId;
    }

    await this.recordTermsAcceptance(
      manager,
      existing.perId,
      dto.termsAccepted,
    );
    await manager.save(existing);
    await this.replaceRoles(manager, existing.perId, [{ roleId, active: true }]);
    await this.saveProfessionalData(
      manager,
      existing.perId,
      dto.professionalData,
    );
    return this.toResponse(manager, existing.perId);
  }

  /**
   * Finds all users.
   * @param filters The filters to apply to the users.
   * @returns The list of users.
   */
  async findAll(filters: {
    status?: UserStatus;
    search?: string;
  }): Promise<UserResponse[]> {
    const query = this.personRepository
      .createQueryBuilder('person')
      .where('person.per_state != :pending', { pending: 'pendiente' })
      .andWhere('person.per_state != :blocked', { blocked: 'bloqueado' })
      .andWhere(
        `EXISTS (
           SELECT 1
           FROM person_rol employee_role
           JOIN rol employee_role_definition
             ON employee_role_definition.rol_id = employee_role.rol_id
           WHERE employee_role.per_id = person.per_id
             AND employee_role_definition.rol_description IN (:...employeeRoles)
         )`,
        { employeeRoles: ASSIGNABLE_ROLES },
      );
    const filterState = filters.status
      ? STATUS_TO_STATE[filters.status]
      : undefined;
    if (filters.status && !filterState) {
      throw new BadRequestException('El filtro de estado no es válido');
    }
    if (filterState) {
      query.andWhere('person.per_state = :state', {
        state: filterState,
      });
    }
    if (filters.search) {
      query.andWhere(
        '(lower(person.per_name) LIKE :search OR lower(person.per_email) LIKE :search)',
        { search: `%${filters.search.trim().toLowerCase()}%` },
      );
    }

    const persons = await query.orderBy('person.per_name', 'ASC').getMany();
    return Promise.all(
      persons.map((person) =>
        this.toResponse(this.dataSource.manager, person.perId, person),
      ),
    );
  }

  /**
   * Finds a user by ID.
   * @param id The user ID.
   * @returns The user.
   * @throws NotFoundException if the user is archived (bloqueado).
   */
  async findOne(id: number): Promise<UserResponse> {
    const person = await this.findByIdOrFail(id);
    if (person.perState === 'bloqueado') {
      throw new NotFoundException(`No existe una persona con id ${id}`);
    }
    return this.toResponse(this.dataSource.manager, id);
  }

  /**
   * Updates a user.
   * Prevents an administrator from modifying their own roles (Separation of Duties);
   * another administrator must perform any role change on their account.
   * @param id The user ID.
   * @param dto The user data.
   * @param actorPersonId The person ID of the authenticated administrator.
   * @returns The updated user.
   * @throws ForbiddenException if the administrator attempts to modify their own roles.
   * @throws ConflictException if the user is archived (bloqueado).
   */
  async update(
    id: number,
    dto: UpdateUserDto,
    actorPersonId: number,
  ): Promise<UserResponse> {
    if (id === actorPersonId && dto.roles !== undefined) {
      await this.securityLogService.logSelfRoleModificationBlocked({
        actorUserId: actorPersonId,
        action: 'update',
        requestedRoleIds: dto.roles.map((role) => role.roleId),
      });
      throw new ForbiddenException({
        error: 'ADMIN_CANNOT_MODIFY_OWN_ROLES',
        message:
          'Un administrador no puede modificar sus propios roles. Otro administrador debe realizar este cambio.',
      });
    }

    const personCheck = await this.findByIdOrFail(id);
    if (personCheck.perState === 'bloqueado') {
      throw new ConflictException({
        error: 'USER_ALREADY_ARCHIVED',
        message: 'No se puede modificar un usuario dado de baja.',
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const person = await this.findByIdOrFail(id, manager);
      if (dto.fullName !== undefined) person.perName = dto.fullName;
      if (dto.cardType !== undefined) person.perCardType = dto.cardType;
      if (dto.identityDocument !== undefined) {
        await this.checkDocument(manager, dto.identityDocument, id);
        person.perIdentityDocument = dto.identityDocument;
      }
      if (dto.phone !== undefined) person.perContactNumber = dto.phone;
      if (dto.birthdate !== undefined) person.perBirthdate = dto.birthdate;
      if (dto.gender !== undefined) person.perGender = dto.gender;
      person.perUpdateDate = new Date();

      // Registro de aceptación de políticas si los términos fueron aceptados
      if (dto.termsAccepted !== undefined && dto.termsAccepted) {
        const pdId = await manager.query<{ pd_id: number }[]>(
          `SELECT pd_id
           FROM policy_documents
           WHERE pd_type = 'data_treatment'
           ORDER BY pd_effective_from DESC
           LIMIT 1`,
        );
        if (pdId[0]?.pd_id) {
          await manager.query(
            `INSERT INTO policy_acceptance (per_id, pd_id)
             VALUES ($1, $2)
             ON CONFLICT (per_id, pd_id) WHERE dep_id IS NULL AND cn_id IS NULL AND app_id IS NULL DO NOTHING`,
            [id, pdId[0].pd_id],
          );
        }
      }

      await manager.save(person);

      if (dto.roles !== undefined) {
        await this.validateAssignableRoles(dto.roles);
        await this.replaceRoles(manager, id, dto.roles);
      }
      await this.saveProfessionalData(manager, id, dto.professionalData);

      this.logger.log(
        `Module:users, Function:update, result-success: personId-${id}, fieldsUpdated-[${Object.keys(dto).join(',')}]`,
      );
      return this.toResponse(manager, id);
    }).catch(mapDocumentConflict);
  }

  /**
   * Updates the status of a user.
   * @param id The user ID.
   * @param dto The status data.
   * @param actorUserId The ID of the user who updated the status.
   * @returns The updated user.
   */
  async updateStatus(
    id: number,
    dto: UpdateUserStatusDto,
    actorUserId: number,
  ): Promise<UserResponse> {
    const person = await this.findByIdOrFail(id);
    if (person.perState === 'bloqueado') {
      throw new ConflictException({
        error: 'USER_ALREADY_ARCHIVED',
        message:
          'La cuenta fue dada de baja y no se puede habilitar desde esta acción.',
      });
    }
    person.perState = STATUS_TO_STATE[dto.status];
    person.perUpdateDate = new Date();
    await this.personRepository.save(person);

    // Auth0 posee las sesiones; el estado `bloqueado` se aplica en authorizeAuth0.
    // Persistimos motivo/actor en security_access_log para auditoria.
    await this.securityLogService.logAccountStatusChange({
      actorUserId,
      targetPersonId: id,
      status: dto.status,
      reason: dto.reason,
    });

    this.logger.log(
      `Module:users, Function:updateStatus, result-success: personId-${id}, newStatus-${dto.status}, actorUserId-${actorUserId}`,
    );

    return this.toResponse(this.dataSource.manager, id);
  }

  /**
   * Archives a user while preserving account and business records for audit.
   * If the user is a psychologist with active appointments (asignada/confirmada),
   * a ConflictException is thrown asking the admin to resolve them first.
   * @param id The user ID.
   * @param actorUserId The administrator performing the archive.
   */
  async remove(id: number, actorUserId: number): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const person = await this.findByIdOrFail(id, manager);
      if (person.perState === 'bloqueado') {
        throw new ConflictException({
          error: 'USER_ALREADY_ARCHIVED',
          message: 'La cuenta ya fue dada de baja.',
        });
      }

      // Verificar si es psicólogo con citas activas antes de bloquear.
      const activeAppointments = await manager.query<{ count: string }[]>(
        `SELECT COUNT(*) AS count
         FROM appointments
         WHERE psy_id = $1
           AND app_state IN ('asignada', 'confirmada')`,
        [id],
      );
      if (Number(activeAppointments?.[0]?.count ?? 0) > 0) {
        throw new ConflictException({
          error: 'PSYCHOLOGIST_HAS_ACTIVE_APPOINTMENTS',
          message:
            'Cancele o realice las citas confirmadas de este psicólogo antes de darlo de baja.',
        });
      }

      person.perState = 'bloqueado';
      person.perUpdateDate = new Date();
      await manager.save(person);
      await manager.query(
        `INSERT INTO security_access_log
           (use_id, security_access_log_section, security_access_log_message)
         VALUES ($1, 'User Management', $2)`,
        [
          actorUserId,
          `Admin changed person ${id} status to 'blocked': Baja lógica desde gestión de usuarios`,
        ],
      );
    });
    this.logger.log(
      `Module:users, Function:remove, result-success: personId-${id}, archived:true`,
    );
  }

  /**
   * Finds a user by ID and throws an error if not found.
   * @param id The user ID.
   * @param manager The entity manager.
   * @returns The user.
   */
  private async findByIdOrFail(
    id: number,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Person> {
    const person = await manager.findOneBy(Person, { perId: id });
    if (!person) {
      throw new NotFoundException(`No existe una persona con id ${id}`);
    }
    return person;
  }

  /**
   * Finds an assignable role and throws an error if not found.
   * @param roleId The role ID.
   * @returns The role.
   */
  private async findAssignableRoleOrFail(roleId: number): Promise<Rol> {
    const role = await this.rolRepository.findOneBy({ rolId: roleId });
    if (!role || !ASSIGNABLE_ROLES.includes(role.rolDescription as never)) {
      throw new BadRequestException({
        error: 'INVALID_ROLE',
        message: 'Debe asignar un rol valido para cuentas del sistema',
        details: { roleId },
      });
    }
    return role;
  }

  /**
   * Validates the assignable roles.
   * @param roles The roles to validate.
   */
  private async validateAssignableRoles(
    roles: AssignedRoleDto[],
  ): Promise<void> {
    await Promise.all(
      roles.map((role) => this.findAssignableRoleOrFail(role.roleId)),
    );
  }

  /**
   * Replaces the roles of a user.
   * @param manager The entity manager.
   * @param personId The user ID.
   * @param roles The roles to replace.
   */
  private async replaceRoles(
    manager: EntityManager,
    personId: number,
    roles: AssignedRoleDto[],
  ): Promise<void> {
    const keepIds = roles.map((role) => role.roleId);
    await manager
      .createQueryBuilder()
      .delete()
      .from(PersonRol)
      .where('per_id = :personId', { personId })
      .andWhere(keepIds.length > 0 ? 'rol_id NOT IN (:...keepIds)' : '1=1', {
        keepIds,
      })
      .andWhere(
        `rol_id NOT IN (
           SELECT rol_id FROM rol WHERE rol_description = :requesterRole
         )`,
        { requesterRole: UserRole.Requester },
      )
      .execute();

    for (const role of roles) {
      const existing = await manager.findOneBy(PersonRol, {
        perId: personId,
        rolId: role.roleId,
      });
      if (existing) {
        existing.active = role.active;
        await manager.save(existing);
      } else {
        await manager.save(
          manager.create(PersonRol, {
            perId: personId,
            rolId: role.roleId,
            active: role.active,
            assignedAt: new Date(),
          }),
        );
      }
    }
  }

  /**
   * Saves the professional data of a user.
   * @param manager The entity manager.
   * @param personId The user ID.
   * @param data The professional data.
   */
  private async saveProfessionalData(
    manager: EntityManager,
    personId: number,
    data?: {
      licenseNumber: string;
      speciality: string;
      termsAccepted?: boolean;
    },
  ): Promise<void> {
    if (!data) return;

    const existing = await manager.findOneBy(Psychologist, { id: personId });
    if (existing) {
      existing.licenseNumber = Number(data.licenseNumber);
      existing.speciality = data.speciality;
      await manager.save(existing);
    } else {
      await manager.save(
        manager.create(Psychologist, {
          id: personId,
          licenseNumber: Number(data.licenseNumber),
          speciality: data.speciality,
        }),
      );
    }

    // Registro de aceptación de políticas si los términos fueron aceptados
    if (data.termsAccepted !== undefined && data.termsAccepted) {
      const pdId = await manager.query<{ pd_id: number }[]>(
        `SELECT pd_id
         FROM policy_documents
         WHERE pd_type = 'schedule_terms'
         ORDER BY pd_effective_from DESC
         LIMIT 1`,
      );
      if (pdId[0]?.pd_id) {
        await manager.query(
          `INSERT INTO policy_acceptance (per_id, pd_id)
           VALUES ($1, $2)
           ON CONFLICT (per_id, pd_id) WHERE dep_id IS NULL AND cn_id IS NULL AND app_id IS NULL DO NOTHING`,
          [personId, pdId[0].pd_id],
        );
      }
    }
  }

  /**
   * Converts a person to a user response.
   * @param manager The entity manager.
   * @param personId The user ID.
   * @param preloaded The preloaded person.
   * @returns The user response.
   */
  private async toResponse(
    manager: EntityManager,
    personId: number,
    preloaded?: Person,
  ): Promise<UserResponse> {
    const person = preloaded ?? (await this.findByIdOrFail(personId, manager));
    const [
      roles,
      account,
      professionalData,
      dataTreatmentAccepted,
      scheduleTermsAccepted,
    ] = await Promise.all([
      manager
        .createQueryBuilder(PersonRol, 'pr')
        .innerJoin(Rol, 'rol', 'rol.rol_id = pr.rol_id')
        .where('pr.per_id = :personId', { personId })
        .select([
          'pr.rolId AS "rolId"',
          'pr.active AS "active"',
          'rol.rolDescription AS "name"',
        ])
        .getRawMany<{ rolId: number; active: boolean; name: string }>(),
      manager.findOneBy(UserAccount, { useId: personId }),
      manager.findOneBy(Psychologist, { id: personId }),
      manager.query<{ exists: boolean }[]>(
        `SELECT EXISTS (
           SELECT 1
           FROM policy_acceptance pa
           JOIN policy_documents pd ON pa.pd_id = pd.pd_id
           WHERE pa.per_id = $1
             AND pd.pd_type = 'data_treatment'
             AND pa.dep_id IS NULL
             AND pa.cn_id IS NULL
             AND pa.app_id IS NULL
         ) AS exists`,
        [personId],
      ),
      manager.query<{ exists: boolean }[]>(
        `SELECT EXISTS (
           SELECT 1
           FROM policy_acceptance pa
           JOIN policy_documents pd ON pa.pd_id = pd.pd_id
           WHERE pa.per_id = $1
             AND pd.pd_type = 'schedule_terms'
             AND pa.dep_id IS NULL
             AND pa.cn_id IS NULL
             AND pa.app_id IS NULL
         ) AS exists`,
        [personId],
      ),
    ]);

    const userRoles: UserRoleResponse[] = roles.map((role) => ({
      id: role.rolId,
      name: role.name,
      active: role.active,
    }));

    return {
      id: person.perId,
      fullName: person.perName,
      cardType: person.perCardType ?? null,
      identityDocument: person.perIdentityDocument?.toString() ?? null,
      email: person.perEmail,
      phone: person.perContactNumber,
      birthdate: person.perBirthdate ? person.perBirthdate.toString() : null,
      gender: person.perGender ?? null,
      termsAccepted: dataTreatmentAccepted[0]?.exists ?? false,
      roles: userRoles,
      status: STATE_TO_STATUS[person.perState],
      lastLoginAt: account?.lastLoginAt?.toISOString() ?? null,
      emailVerified: account ? account.emailVerified : null,
      createdAt: person.perCreatedAt.toISOString(),
      createdBy: person.perCreatedBy,
      professionalData: professionalData
        ? {
            licenseNumber: professionalData.licenseNumber.toString(),
            speciality: professionalData.speciality,
            termsAccepted: scheduleTermsAccepted[0]?.exists ?? false,
          }
        : undefined,
    };
  }
}

function documentConflict(): ConflictException {
  const message = 'Ya existe una persona registrada con este número de documento. Verifica el número ingresado.';
  return new ConflictException({
    error: 'DOCUMENT_ALREADY_REGISTERED',
    message,
    errors: { identityDocument: message },
  });
}

// A concurrent registration can still win after the initial check.
function mapDocumentConflict(error: unknown): never {
  const driver = (error as { driverError?: { code?: string; constraint?: string } })?.driverError;
  if (driver?.code === '23505' && driver.constraint === 'Person_idocument_uq') {
    throw documentConflict();
  }
  throw error;
}
