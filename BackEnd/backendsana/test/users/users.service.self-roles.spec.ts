import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { UsersService } from '../../src/users/users.service.js';
import { UserRole } from '../../src/models/user-role.enum.js';

function setup() {
  const personRepository = {
    findOneBy: vi.fn(),
  };
  const rolRepository = {
    findOneBy: vi.fn(),
  };

  const qbDelete = {
    delete: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    execute: vi.fn().mockResolvedValue(undefined),
  };
  const qbSelect = {
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    getRawMany: vi
      .fn()
      .mockResolvedValue([{ rolId: 1, active: true, name: 'administrador' }]),
    getOne: vi.fn().mockResolvedValue(null),
  };

  const manager = {
    findOneBy: vi.fn(),
    save: vi.fn(async (entity: unknown) => entity),
    create: vi.fn((_entity: unknown, payload: Record<string, unknown>) => ({
      perId: 100,
      perCreatedAt: new Date('2026-10-01T00:00:00.000Z'),
      ...payload,
    })),
    exists: vi.fn().mockResolvedValue(false),
    query: vi.fn().mockResolvedValue([{ exists: false }]),
    createQueryBuilder: vi.fn((entity?: unknown) =>
      entity ? qbSelect : qbDelete,
    ),
  };

  const dataSource = {
    manager,
    transaction: vi.fn(async (callback: (m: typeof manager) => Promise<unknown>) =>
      callback(manager),
    ),
  };

  const securityLogService = {
    logSelfRoleModificationBlocked: vi.fn().mockResolvedValue(undefined),
    logAccountStatusChange: vi.fn().mockResolvedValue(undefined),
  };

  const emailService = {
    enqueueEmail: vi.fn().mockResolvedValue(undefined),
  };

  const service = new UsersService(
    personRepository as never,
    {} as never,
    {} as never,
    rolRepository as never,
    dataSource as never,
    securityLogService as never,
    emailService as never,
  );

  return {
    service,
    personRepository,
    rolRepository,
    manager,
    dataSource,
    securityLogService,
    qbDelete,
    qbSelect,
  };
}

function makePerson(overrides: Record<string, unknown> = {}) {
  return {
    perId: 42,
    perName: 'Admin Uno',
    perCardType: 'CC',
    perIdentityDocument: '10203040',
    perEmail: 'admin1@gmail.com',
    perContactNumber: '3001234567',
    perBirthdate: null,
    perGender: null,
    perState: 'activo',
    perCreatedAt: new Date('2026-10-01T00:00:00.000Z'),
    perCreatedBy: 1,
    ...overrides,
  };
}

describe('UsersService admin self-role modification protection (Separation of Duties)', () => {
  describe('update (PATCH /users/:id)', () => {
    it('forbids an administrator from adding other roles to their own account and audits the attempt', async () => {
      const { service, dataSource, securityLogService } = setup();

      await expect(
        service.update(
          42,
          {
            roles: [
              { roleId: 1, active: true },
              { roleId: 5, active: true },
            ],
          },
          42,
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: expect.objectContaining({
          error: 'ADMIN_CANNOT_MODIFY_OWN_ROLES',
        }),
      });

      expect(securityLogService.logSelfRoleModificationBlocked).toHaveBeenCalledWith({
        actorUserId: 42,
        action: 'update',
        requestedRoleIds: [1, 5],
      });
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('forbids an administrator from removing or deactivating their own roles or piggybacking roles with profile edits', async () => {
      const { service, dataSource, securityLogService } = setup();

      await expect(
        service.update(
          42,
          {
            fullName: 'Nombre Modificado',
            roles: [{ roleId: 1, active: false }],
          },
          42,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(securityLogService.logSelfRoleModificationBlocked).toHaveBeenCalledWith({
        actorUserId: 42,
        action: 'update',
        requestedRoleIds: [1],
      });
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('blocks a document assigned to another person on update', async () => {
      const { service, manager } = setup();
      manager.findOneBy.mockResolvedValue(makePerson());
      manager.exists.mockResolvedValueOnce(true);
      await expect(service.update(42, { identityDocument: '88776655' }, 10))
        .rejects.toMatchObject({ status: 409, response: { error: 'DOCUMENT_ALREADY_REGISTERED' } });
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('allows an administrator to update their own basic fields when roles are omitted', async () => {
      const { service, manager, securityLogService } = setup();
      const admin = makePerson({ perId: 42 });
      manager.findOneBy.mockImplementation(async (entity: { name?: string }) => {
        if (entity?.name === 'Person') return admin;
        return null;
      });

      const updated = await service.update(
        42,
        { fullName: 'Admin Actualizado', phone: '3009998877' },
        42,
      );

      expect(updated.fullName).toBe('Admin Actualizado');
      expect(updated.phone).toBe('3009998877');
      expect(securityLogService.logSelfRoleModificationBlocked).not.toHaveBeenCalled();
    });

    it('allows ANOTHER administrator to modify the roles of an administrator', async () => {
      const { service, manager, rolRepository, securityLogService, qbDelete } =
        setup();
      const targetAdmin = makePerson({ perId: 42 });
      manager.findOneBy.mockImplementation(async (entity: { name?: string }) => {
        if (entity?.name === 'Person') return targetAdmin;
        return null;
      });
      rolRepository.findOneBy
        .mockResolvedValueOnce({ rolId: 1, rolDescription: UserRole.Administrator })
        .mockResolvedValueOnce({ rolId: 5, rolDescription: UserRole.Psychologist });

      await service.update(
        42,
        {
          roles: [
            { roleId: 1, active: true },
            { roleId: 5, active: true },
          ],
        },
        99, // different administrator
      );

      expect(securityLogService.logSelfRoleModificationBlocked).not.toHaveBeenCalled();
      expect(qbDelete.execute).toHaveBeenCalledOnce();
    });
  });

  describe('create (POST /users)', () => {
    it('forbids an administrator from creating or reassigning a role using their own email', async () => {
      const { service, personRepository, dataSource, securityLogService } =
        setup();
      personRepository.findOneBy.mockResolvedValue(
        makePerson({
          perId: 42,
          perEmail: 'admin1@gmail.com',
          perIdentityDocument: '10203040',
        }),
      );

      await expect(
        service.create(
          {
            fullName: 'Admin Uno',
            identityDocument: '99999999',
            email: '  ADMIN1@Gmail.com ',
            phone: '3001234567',
            roleId: 5,
          },
          42,
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: expect.objectContaining({
          error: 'ADMIN_CANNOT_MODIFY_OWN_ROLES',
        }),
      });

      expect(securityLogService.logSelfRoleModificationBlocked).toHaveBeenCalledWith({
        actorUserId: 42,
        action: 'create',
        requestedRoleIds: [5],
      });
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('forbids an administrator from creating an account with another role using their own identity document', async () => {
      const { service, personRepository, dataSource, securityLogService } =
        setup();
      personRepository.findOneBy.mockResolvedValue(
        makePerson({
          perId: 42,
          perEmail: 'admin1@gmail.com',
          perIdentityDocument: 10203040,
        }),
      );

      await expect(
        service.create(
          {
            fullName: 'Admin Alterno',
            identityDocument: '10203040',
            email: 'otro.correo@gmail.com',
            phone: '3001234567',
            roleId: 5,
          },
          42,
        ),
      ).rejects.toMatchObject({
        status: 403,
        response: expect.objectContaining({
          error: 'ADMIN_CANNOT_MODIFY_OWN_ROLES',
        }),
      });

      expect(securityLogService.logSelfRoleModificationBlocked).toHaveBeenCalledWith({
        actorUserId: 42,
        action: 'create',
        requestedRoleIds: [5],
      });
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it.each(['existing', 'concurrent'])('returns 409 for a %s duplicate document', async (mode) => {
      const { service, manager, rolRepository } = setup();
      rolRepository.findOneBy.mockResolvedValue({ rolId: 5, rolDescription: UserRole.Psychologist });
      if (mode === 'existing') manager.exists.mockResolvedValueOnce(true);
      else manager.save.mockRejectedValueOnce({
        driverError: { code: '23505', constraint: 'Person_idocument_uq' },
      });
      await expect(service.create({
        fullName: 'Dra. Elena', identityDocument: '88776655', email: 'elena@gmail.com',
        phone: '3001112233', roleId: 5,
      }, 42)).rejects.toMatchObject({
        status: 409, response: { error: 'DOCUMENT_ALREADY_REGISTERED',
          errors: { identityDocument: expect.stringContaining('documento') } },
      });
      if (mode === 'existing') expect(manager.save).not.toHaveBeenCalled();
    });

    it('allows an administrator to create an account for a different person', async () => {
      const { service, personRepository, rolRepository, manager, securityLogService } =
        setup();
      personRepository.findOneBy.mockResolvedValue(
        makePerson({
          perId: 42,
          perEmail: 'admin1@gmail.com',
          perIdentityDocument: '10203040',
        }),
      );
      rolRepository.findOneBy.mockResolvedValue({
        rolId: 5,
        rolDescription: UserRole.Psychologist,
      });
      const createdPerson = makePerson({
        perId: 100,
        perName: 'Dra. Elena',
        perEmail: 'elena@gmail.com',
        perIdentityDocument: '88776655',
      });
      manager.findOneBy.mockImplementation(async (entity: { name?: string }) => {
        if (entity?.name === 'Person') return createdPerson;
        return null;
      });

      const created = await service.create(
        {
          fullName: 'Dra. Elena',
          identityDocument: '88776655',
          email: 'elena@gmail.com',
          phone: '3001112233',
          roleId: 5,
        },
        42,
      );

      expect(created.id).toBe(100);
      expect(securityLogService.logSelfRoleModificationBlocked).not.toHaveBeenCalled();
    });
  });
});
