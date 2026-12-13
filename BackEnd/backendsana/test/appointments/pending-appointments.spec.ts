import { describe, expect, it, vi } from 'vitest';
import { AppointmentsService } from '../../src/appointments/appointments.service.js';
import { AppointmentsRepository } from '../../src/appointments/appointments.repository.js';
import { ScheduleRepository } from '../../src/schedule/schedule.repository.js';
import { CarePackagesService } from '../../src/care-packages/care-packages.service.js';

function baseRequest(overrides: Record<string, unknown> = {}) {
  return {
    requesterName: 'Ana Solicitante',
    requesterCardType: 'CC',
    requesterIdentityDocument: '10212265698',
    requesterContactNumber: '3001234567',
    requesterEmail: 'ana@example.com',
    requesterBirthdate: '1990-01-01',
    requesterTermsAccepted: true,
    patientType: 'self',
    appType: 'virtual',
    ...overrides,
  };
}

function setupAppointmentsService() {
  const repository = {
    relationshipExists: vi.fn().mockResolvedValue(true),
    createRequest: vi.fn().mockResolvedValue(42),
    createRequestForExistingDependent: vi.fn().mockResolvedValue({
      appId: 77,
      requesterName: 'Ana Solicitante',
      requesterEmail: 'ana@example.com',
      dependentName: 'Samuel',
    }),
    findById: vi.fn(),
    findPsychologists: vi.fn().mockResolvedValue([
      { psyId: 8, name: 'Psicóloga A', speciality: 'General', licenseNumber: 1 },
      { psyId: 9, name: 'Psicóloga B', speciality: 'Infantil', licenseNumber: 2 },
    ]),
    findPsychologistEmail: vi.fn().mockResolvedValue('psy@example.com'),
    recordAssignmentHistory: vi.fn().mockResolvedValue(undefined),
    saveCalendarEventId: vi.fn().mockResolvedValue(undefined),
  };
  const scheduleService = {
    confirmAppointmentSlot: vi.fn().mockResolvedValue(true),
    assignAppointmentSlot: vi.fn().mockResolvedValue('assigned'),
    checkPsychologistAvailability: vi.fn().mockResolvedValue(true),
    findPublicAvailability: vi.fn().mockResolvedValue([]),
  };
  const emailService = { enqueueEmail: vi.fn().mockResolvedValue(undefined) };
  const calendarService = {
    createAppointmentEvent: vi.fn().mockResolvedValue('evt-123'),
  };

  return {
    service: new AppointmentsService(
      repository as never,
      scheduleService as never,
      emailService as never,
      calendarService as never,
    ),
    repository,
    scheduleService,
    emailService,
    calendarService,
  };
}

function createTransactionalRepo() {
  const manager = { query: vi.fn() };
  const dataSource = {
    query: vi.fn(),
    transaction: vi.fn(async (cb: (m: typeof manager) => Promise<unknown>) => cb(manager)),
  };
  return {
    repository: new AppointmentsRepository(dataSource as never),
    manager,
    dataSource,
  };
}

function setupCarePackagesService() {
  const queryMock = vi.fn();
  const db = {
    query: queryMock,
    transaction: vi.fn(async (cb: (m: { query: typeof queryMock }) => Promise<unknown>) =>
      cb({ query: queryMock }),
    ),
  };
  const schedule = {
    findAvailability: vi.fn().mockResolvedValue([]),
  };
  const alerts = { notifySchedulingTeam: vi.fn() };
  return {
    service: new CarePackagesService(db as never, schedule as never, undefined, alerts as never),
    alerts,
    queryMock,
    schedule,
  };
}

describe('Pending valuation requests when no slots are available', () => {
  it('allows creating a pending valuation request without appDate when public availability is empty', async () => {
    const { service, repository, scheduleService } = setupAppointmentsService();
    scheduleService.findPublicAvailability.mockResolvedValue([]);

    const result = await service.requestAppointment(baseRequest() as never);

    expect(result.appId).toBe(42);
    expect(scheduleService.findPublicAvailability).toHaveBeenCalledWith(
      expect.objectContaining({ duration: 40, delayHours: 720 }),
    );
    expect(repository.createRequest).toHaveBeenCalledWith(
      expect.not.objectContaining({ hasPublicAvailability: true }),
    );
  });

  it('flags hasPublicAvailability=true on requestAppointment when slots exist and appDate is omitted', async () => {
    const { service, repository, scheduleService } = setupAppointmentsService();
    scheduleService.findPublicAvailability.mockResolvedValue([
      { date: '2099-05-01', startTime: '09:00:00', endTime: '09:40:00' },
    ]);

    await service.requestAppointment(baseRequest() as never);

    expect(repository.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({ hasPublicAvailability: true, slot: null }),
    );
  });

  it('rejects first-time pending valuation in repository with 409 AVAILABILITY_EXISTS when slots are available', async () => {
    const { repository, manager } = createTransactionalRepo();
    manager.query
      .mockResolvedValueOnce([
        {
          per_id: 7,
          identity_document: '10212265698',
          matches_identity_document: true,
          matches_email: true,
          has_user: false,
        },
      ])
      .mockResolvedValueOnce([]) // ensureRequesterRole
      .mockResolvedValueOnce([]) // blocking care_packages
      .mockResolvedValueOnce([]) // open valuation
      .mockResolvedValueOnce([{ count: 0 }]); // countPriorAppointments = 0

    await expect(
      repository.createRequest({
        requester: {
          name: 'Ana',
          cardType: 'CC',
          identityDocument: '10212265698',
          contactNumber: '3001234567',
          email: 'ana@example.com',
          birthdate: '1990-01-01',
          termsAccepted: true,
        },
        dependent: null,
        appType: 'virtual',
        appReason: null,
        slot: null,
        hasPublicAvailability: true,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'AVAILABILITY_EXISTS' }),
    });
  });

  it('still allows returning patients (priorCount > 0) to create pending valuations when slots exist', async () => {
    const { repository, manager } = createTransactionalRepo();
    manager.query
      .mockResolvedValueOnce([
        {
          per_id: 7,
          identity_document: '10212265698',
          matches_identity_document: true,
          matches_email: true,
          has_user: false,
        },
      ])
      .mockResolvedValueOnce([]) // ensureRequesterRole
      .mockResolvedValueOnce([]) // blocking care_packages
      .mockResolvedValueOnce([]) // open valuation
      .mockResolvedValueOnce([{ count: 1 }]) // returning patient (priorCount > 0)
      .mockResolvedValueOnce([{ app_id: 88 }]) // INSERT INTO appointments
      .mockResolvedValueOnce([]) // policy doc 1
      .mockResolvedValueOnce([]) // policy doc 2
      .mockResolvedValueOnce([]); // policy doc 3

    await expect(
      repository.createRequest({
        requester: {
          name: 'Ana',
          cardType: 'CC',
          identityDocument: '10212265698',
          contactNumber: '3001234567',
          email: 'ana@example.com',
          birthdate: '1990-01-01',
          termsAccepted: true,
        },
        dependent: null,
        appType: 'virtual',
        appReason: null,
        slot: null,
        hasPublicAvailability: true,
      }),
    ).resolves.toBe(88);
  });

  it('rejects first-time dependent pending valuation with 409 AVAILABILITY_EXISTS when slots exist', async () => {
    const { repository, manager } = createTransactionalRepo();
    manager.query
      .mockResolvedValueOnce([
        {
          dep_id: 1,
          dep_name: 'Samuel',
          dep_birthdate: '2016-05-14',
          per_id: 13,
          per_name: 'Ana',
          per_email: 'ana@example.com',
          per_identity_document: '10212265698',
          per_card_type: 'CC',
          per_contact_number: '3001234567',
          per_birthdate: '1990-01-01',
        },
      ])
      .mockResolvedValueOnce([]) // blocking care_packages
      .mockResolvedValueOnce([]) // open valuation
      .mockResolvedValueOnce([{ count: 0 }]); // priorCount = 0

    await expect(
      repository.createRequestForExistingDependent({
        requesterId: 13,
        depId: 1,
        appType: 'virtual',
        appReason: null,
        dependentTermsAccepted: true,
        slot: null,
        hasPublicAvailability: true,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'AVAILABILITY_EXISTS' }),
    });
  });

  it('forwards hasPublicAvailability=true on requestDependentAppointment when slots exist', async () => {
    const { service, repository, scheduleService } = setupAppointmentsService();
    scheduleService.findPublicAvailability.mockResolvedValue([
      { date: '2099-05-01', startTime: '09:00:00', endTime: '09:40:00' },
    ]);

    await service.requestDependentAppointment(
      1,
      { appType: 'virtual', dependentTermsAccepted: true },
      { personId: 13, userId: 13, roles: ['consultante'] } as never,
    );

    expect(repository.createRequestForExistingDependent).toHaveBeenCalledWith(
      expect.objectContaining({ hasPublicAvailability: true, slot: null }),
    );
  });
});

describe('Secretary extraordinary slot assignment and confirmation', () => {
  it('allows secretary to assign an extraordinary slot even when psychologist has no general availability', async () => {
    const { service, repository, scheduleService } = setupAppointmentsService();
    const futureDate = '2099-05-01T14:00:00.000Z';
    scheduleService.checkPsychologistAvailability.mockResolvedValue(false);
    repository.findById
      .mockResolvedValueOnce({ appId: 42, appState: 'pendiente', requesterId: 10, carePackageId: null, psychologistId: null })
      .mockResolvedValueOnce({ appId: 42, appState: 'asignada', psychologistId: 8, appDate: futureDate });

    const updated = await service.assignAppointment(
      42,
      { psyId: 8, appDate: futureDate, allowExtraordinarySlot: true },
      3,
    );

    expect(updated.appState).toBe('asignada');
    expect(scheduleService.checkPsychologistAvailability).not.toHaveBeenCalled();
    expect(scheduleService.assignAppointmentSlot).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: 42,
        psychologistId: 8,
        secretaryUserId: 3,
        duration: 40,
        allowExtraordinarySlot: true,
      }),
    );
  });

  it('rejects extraordinary slot assignment or confirmation for a past timestamp', async () => {
    const { service, repository } = setupAppointmentsService();
    const pastDate = '2020-01-01T14:00:00.000Z';
    repository.findById.mockResolvedValue({
      appId: 42,
      appState: 'pendiente',
      requesterId: 10,
      carePackageId: null,
      psychologistId: null,
    });

    await expect(
      service.assignAppointment(
        42,
        { psyId: 8, appDate: pastDate, allowExtraordinarySlot: true },
        3,
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ error: 'INVALID_APPOINTMENT_DATE' }),
    });

    await expect(
      service.confirmAppointment(
        42,
        { psyId: 8, appDate: pastDate, allowExtraordinarySlot: true },
        3,
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ error: 'INVALID_APPOINTMENT_DATE' }),
    });
  });

  it('allows changing the slot time with the same psychologist when already asignada, but rejects identical slot', async () => {
    const { service, repository, scheduleService } = setupAppointmentsService();
    repository.findById
      .mockResolvedValueOnce({
        appId: 42,
        appState: 'asignada',
        psychologistId: 8,
        requesterId: 10,
        appDate: '2099-05-01T14:00:00.000Z',
        appType: 'virtual',
        carePackageId: null,
      })
      .mockResolvedValueOnce({
        appId: 42,
        appState: 'asignada',
        psychologistId: 8,
        appDate: '2099-05-02T15:00:00.000Z',
      });

    await expect(
      service.assignAppointment(
        42,
        { psyId: 8, appDate: '2099-05-02T15:00:00.000Z', allowExtraordinarySlot: true },
        3,
      ),
    ).resolves.toMatchObject({ appDate: '2099-05-02T15:00:00.000Z' });
    expect(scheduleService.assignAppointmentSlot).toHaveBeenCalledOnce();

    repository.findById.mockResolvedValueOnce({
      appId: 42,
      appState: 'asignada',
      psychologistId: 8,
      requesterId: 10,
      appDate: '2099-05-01T14:00:00.000Z',
      appType: 'virtual',
      carePackageId: null,
    });

    await expect(
      service.assignAppointment(
        42,
        { psyId: 8, appDate: '2099-05-01T14:00:00.000Z', allowExtraordinarySlot: true },
        3,
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ error: 'ALREADY_ASSIGNED_TO_SAME_PSYCHOLOGIST' }),
    });
  });

  it('prevents assigning or confirming a care-package appointment with a different psychologist', async () => {
    const { service, repository } = setupAppointmentsService();
    const futureDate = '2099-05-01T14:00:00.000Z';
    repository.findById.mockResolvedValue({
      appId: 42,
      appState: 'pendiente',
      requesterId: 10,
      carePackageId: 5,
      psychologistId: 8,
    });

    await expect(
      service.assignAppointment(
        42,
        { psyId: 9, appDate: futureDate, allowExtraordinarySlot: true },
        3,
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ error: 'PACKAGE_PSYCHOLOGIST_MISMATCH' }),
    });

    await expect(
      service.confirmAppointment(
        42,
        { psyId: 9, appDate: futureDate, allowExtraordinarySlot: true },
        3,
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ error: 'PACKAGE_PSYCHOLOGIST_MISMATCH' }),
    });
  });

  it('confirms a pending request directly with an extraordinary slot and triggers notifications', async () => {
    const { service, repository, scheduleService, emailService, calendarService } =
      setupAppointmentsService();
    const futureDate = '2099-05-01T14:00:00.000Z';
    repository.findById
      .mockResolvedValueOnce({
        appId: 42,
        appState: 'pendiente',
        requesterId: 10,
        carePackageId: null,
        psychologistId: null,
      })
      .mockResolvedValueOnce({
        appId: 42,
        appState: 'confirmada',
        psychologistId: 8,
        psychologistName: 'Psicóloga A',
        requesterName: 'Ana Solicitante',
        requesterEmail: 'ana@example.com',
        patientName: 'Ana Solicitante',
        appDate: futureDate,
        appDuration: 40,
        appType: 'virtual',
      });

    const updated = await service.confirmAppointment(
      42,
      { psyId: 8, appDate: futureDate, allowExtraordinarySlot: true },
      3,
    );

    expect(updated.appState).toBe('confirmada');
    expect(scheduleService.confirmAppointmentSlot).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: 42,
        psyId: 8,
        appDuration: 40,
        allowExtraordinarySlot: true,
      }),
    );
    expect(emailService.enqueueEmail).toHaveBeenCalledTimes(2);
    expect(calendarService.createAppointmentEvent).toHaveBeenCalledOnce();
  });
});

describe('ScheduleRepository extraordinary slots and reservation safety', () => {
  it('assignAppointmentSlot skips schedule block lookup when allowExtraordinarySlot=true but still checks conflicts and reserves occupancy', async () => {
    const manager = { query: vi.fn() };
    const dataSource = {
      query: vi.fn(),
      transaction: vi.fn(async (cb: (m: typeof manager) => Promise<unknown>) => cb(manager)),
    };
    manager.query
      .mockResolvedValueOnce([{ app_state: 'pendiente', psy_id: null }])
      .mockResolvedValueOnce([]) // advisory lock
      .mockResolvedValueOnce([{ exists: false }]) // occupiedConflict
      .mockResolvedValueOnce([{ exists: false }]) // assignedConflict
      .mockResolvedValueOnce([]) // UPDATE appointments
      .mockResolvedValueOnce([]); // UPSERT schedule_occupancy

    const repository = new ScheduleRepository(dataSource as never);
    const result = await repository.assignAppointmentSlot({
      appId: 42,
      secretaryUserId: 3,
      psyId: 8,
      appDate: new Date('2099-05-01T14:00:00.000Z'),
      appDuration: 40,
      allowExtraordinarySlot: true,
    });

    expect(result).toBe('assigned');
    expect(manager.query).toHaveBeenCalledTimes(6);
    expect(
      manager.query.mock.calls.some(([sql]) => String(sql).includes('FROM schedule\n')),
    ).toBe(false);
    expect(manager.query.mock.calls[2][0]).toContain('FROM schedule_occupancy');
    expect(manager.query.mock.calls[3][0]).toContain('FROM appointments');
    expect(manager.query.mock.calls[5][0]).toContain('INSERT INTO schedule_occupancy');
  });

  it('assignAppointmentSlot rejects extraordinary slot with slot_taken when psychologist already has an overlapping appointment', async () => {
    const manager = { query: vi.fn() };
    const dataSource = {
      query: vi.fn(),
      transaction: vi.fn(async (cb: (m: typeof manager) => Promise<unknown>) => cb(manager)),
    };
    manager.query
      .mockResolvedValueOnce([{ app_state: 'pendiente', psy_id: null }])
      .mockResolvedValueOnce([]) // advisory lock
      .mockResolvedValueOnce([{ exists: false }]) // occupiedConflict
      .mockResolvedValueOnce([{ exists: true }]); // assignedConflict

    const repository = new ScheduleRepository(dataSource as never);
    await expect(
      repository.assignAppointmentSlot({
        appId: 42,
        secretaryUserId: 3,
        psyId: 8,
        appDate: new Date('2099-05-01T14:00:00.000Z'),
        appDuration: 40,
        allowExtraordinarySlot: true,
      }),
    ).resolves.toBe('slot_taken');
  });

  it('confirmWithSchedule confirms an extraordinary pending slot directly without requiring a published block', async () => {
    const manager = { query: vi.fn() };
    const dataSource = {
      query: vi.fn(),
      transaction: vi.fn(async (cb: (m: typeof manager) => Promise<unknown>) => cb(manager)),
    };
    manager.query
      .mockResolvedValueOnce([{ psy_id: null, app_state: 'pendiente' }])
      .mockResolvedValueOnce([]) // advisory lock
      .mockResolvedValueOnce([{ app_date: null, app_duration: null }])
      .mockResolvedValueOnce([{ exists: false }]) // occupiedConflict
      .mockResolvedValueOnce([{ exists: false }]) // assignedConflict
      .mockResolvedValueOnce([]) // UPDATE appointments -> confirmada
      .mockResolvedValueOnce([]); // UPSERT schedule_occupancy

    const repository = new ScheduleRepository(dataSource as never);
    await expect(
      repository.confirmWithSchedule({
        appId: 42,
        secretaryUserId: 3,
        psyId: 8,
        appDate: new Date('2099-05-01T14:00:00.000Z'),
        appDuration: 40,
        allowExtraordinarySlot: true,
      }),
    ).resolves.toBe('confirmed');
    expect(manager.query).toHaveBeenCalledTimes(7);
  });

  it('confirmWithSchedule seamlessly confirms an already-assigned extraordinary slot even without repeating allowExtraordinarySlot', async () => {
    const appDate = new Date('2099-05-01T14:00:00.000Z');
    const manager = { query: vi.fn() };
    const dataSource = {
      query: vi.fn(),
      transaction: vi.fn(async (cb: (m: typeof manager) => Promise<unknown>) => cb(manager)),
    };
    manager.query
      .mockResolvedValueOnce([{ psy_id: 8, app_state: 'asignada' }])
      .mockResolvedValueOnce([]) // advisory lock
      .mockResolvedValueOnce([{ app_date: appDate, app_duration: 40 }])
      .mockResolvedValueOnce([{ exists: false }]) // no public schedule block
      .mockResolvedValueOnce([{ exists: true }]) // already reserved in schedule_occupancy for this app_id
      .mockResolvedValueOnce([{ exists: false }]) // occupiedConflict
      .mockResolvedValueOnce([{ exists: false }]) // assignedConflict
      .mockResolvedValueOnce([]) // UPDATE appointments -> confirmada
      .mockResolvedValueOnce([]); // UPSERT schedule_occupancy

    const repository = new ScheduleRepository(dataSource as never);
    await expect(
      repository.confirmWithSchedule({
        appId: 42,
        secretaryUserId: 3,
        psyId: 8,
        appDate,
        appDuration: 40,
      }),
    ).resolves.toBe('confirmed');
  });
});

describe('CarePackagesService pending sessions and follow-up valuations', () => {
  it('creates a pending session inside an active care package when treating psychologist has no availability', async () => {
    const { service, queryMock, schedule, alerts } = setupCarePackagesService();
    schedule.findAvailability.mockResolvedValue([]);
    queryMock
      .mockResolvedValueOnce([
        {
          cp_id: 1,
          cp_state: 'activo',
          cp_session_limit: 4,
          psy_id: 10,
          req_id: 42,
          cp_patient_person_id: 42,
          cp_patient_dependent_id: null,
          app_type: 'virtual',
        },
      ])
      .mockResolvedValueOnce([{ count: 1 }]) // used quota
      .mockResolvedValueOnce([{ psy_id: 10 }]) // active psychologist
      .mockResolvedValueOnce([]) // no existing pending session in package
      .mockResolvedValueOnce([
        {
          appId: 91,
          appDate: null,
          appState: 'pendiente',
          appKind: 'paquete',
          psychologistId: 10,
          carePackageId: 1,
        },
      ]);

    const created = await service.scheduleAppointment(1, {}, { requesterId: 42 });

    expect(alerts.notifySchedulingTeam).toHaveBeenCalledWith(91);
    expect(created).toMatchObject({
      appId: 91,
      appDate: null,
      appState: 'pendiente',
      appKind: 'paquete',
      psychologistId: 10,
      carePackageId: 1,
    });
    expect(schedule.findAvailability).toHaveBeenCalledWith(
      expect.objectContaining({ psychologistIds: '10', duration: 40, delayHours: 720 }),
    );
    expect(
      queryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO schedule_occupancy')),
    ).toBe(false);
  });

  it('rejects pending care-package session with 409 AVAILABILITY_EXISTS when psychologist has slots', async () => {
    const { service, queryMock, schedule, alerts } = setupCarePackagesService();
    schedule.findAvailability.mockResolvedValue([
      { date: '2099-05-01', startTime: '09:00:00', endTime: '09:40:00', psychologists: [] },
    ]);
    queryMock
      .mockResolvedValueOnce([
        {
          cp_id: 1,
          cp_state: 'activo',
          cp_session_limit: 4,
          psy_id: 10,
          req_id: 42,
          cp_patient_person_id: 42,
          cp_patient_dependent_id: null,
          app_type: 'virtual',
        },
      ])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([{ psy_id: 10 }])
      .mockResolvedValueOnce([]);

    await expect(
      service.scheduleAppointment(1, {}, { requesterId: 42 }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'AVAILABILITY_EXISTS' }),
    });
    expect(alerts.notifySchedulingTeam).not.toHaveBeenCalled();
  });

  it('rejects duplicate pending session in the same care package with 409 PENDING_APPOINTMENT_ALREADY_EXISTS', async () => {
    const { service, queryMock } = setupCarePackagesService();
    queryMock
      .mockResolvedValueOnce([
        {
          cp_id: 1,
          cp_state: 'activo',
          cp_session_limit: 4,
          psy_id: 10,
          req_id: 42,
          cp_patient_person_id: 42,
          cp_patient_dependent_id: null,
          app_type: 'virtual',
        },
      ])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([{ psy_id: 10 }])
      .mockResolvedValueOnce([{ app_id: 90 }]); // existing pending

    await expect(
      service.scheduleAppointment(1, {}, { requesterId: 42 }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'PENDING_APPOINTMENT_ALREADY_EXISTS' }),
    });
  });

  it('allows secretary (but not requester) to book an extraordinary slot directly in an active package', async () => {
    const { service, queryMock } = setupCarePackagesService();
    const futureDate = '2099-05-01T14:00:00.000Z';
    const pkgRow = {
      cp_id: 1,
      cp_state: 'activo',
      cp_session_limit: 4,
      psy_id: 10,
      req_id: 42,
      cp_patient_person_id: 42,
      cp_patient_dependent_id: null,
      app_type: 'virtual',
    };

    // Secretary call with allowExtraordinarySlot=true skips schedule block check
    queryMock
      .mockResolvedValueOnce([pkgRow])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([]) // advisory lock
      .mockResolvedValueOnce([{ '?column?': 1 }]) // overlap-only check
      .mockResolvedValueOnce([{ appId: 95, appDate: futureDate, appKind: 'paquete', carePackageId: 1 }])
      .mockResolvedValueOnce([]); // schedule_occupancy insert

    await service.scheduleAppointment(
      1,
      { appDate: futureDate, allowExtraordinarySlot: true },
      { secretaryId: 3 },
    );

    const secretarySlotSql = String(queryMock.mock.calls[3][0]);
    expect(secretarySlotSql).not.toContain('FROM schedule s');
    expect(secretarySlotSql).toContain('FROM schedule_occupancy');

    // Requester call with allowExtraordinarySlot=true MUST ignore the flag and still check schedule blocks
    queryMock.mockReset();
    queryMock
      .mockResolvedValueOnce([pkgRow])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([]) // advisory lock
      .mockResolvedValueOnce([]); // no published block -> fails

    await expect(
      service.scheduleAppointment(
        1,
        { appDate: futureDate, allowExtraordinarySlot: true },
        { requesterId: 42 },
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'SCHEDULE_SLOT_TAKEN' }),
    });
    const requesterSlotSql = String(queryMock.mock.calls[3][0]);
    expect(requesterSlotSql).toContain('FROM schedule s');
  });

  it('discards pending sessions when closing a care package', async () => {
    const { service, queryMock } = setupCarePackagesService();
    queryMock
      .mockResolvedValueOnce([{ cp_id: 1, cp_state: 'activo' }])
      .mockResolvedValueOnce([]) // cancel assigned/confirmed
      .mockResolvedValueOnce([]) // discard pending
      .mockResolvedValueOnce([]) // delete occupancy
      .mockResolvedValueOnce([]) // close package
      .mockResolvedValueOnce([{ id: 1, state: 'cancelado' }]); // find(id)

    await service.close(1, 'cancelado', { reason: 'Cierre administrativo' }, 3);

    expect(
      queryMock.mock.calls.some(
        ([sql]) =>
          String(sql).includes("app_state = 'descartada'") &&
          String(sql).includes("app_state = 'pendiente'"),
      ),
    ).toBe(true);
  });

  it('creates a pending follow-up valuation when treating psychologist has no availability and rejects when slots exist', async () => {
    const { service, queryMock, schedule, alerts } = setupCarePackagesService();
    const finalizedPkg = {
      cp_id: 1,
      cp_state: 'finalizado',
      psy_id: 10,
      req_id: 42,
      cp_patient_person_id: 42,
      cp_patient_dependent_id: null,
      app_type: 'virtual',
    };

    schedule.findAvailability.mockResolvedValueOnce([]);
    queryMock
      .mockResolvedValueOnce([finalizedPkg])
      .mockResolvedValueOnce([]) // active/suggested packages
      .mockResolvedValueOnce([]) // newer finalized
      .mockResolvedValueOnce([]) // open valuation
      .mockResolvedValueOnce([{ psy_id: 10 }]) // active psy
      .mockResolvedValueOnce([
        {
          appId: 99,
          appDate: null,
          appState: 'pendiente',
          appKind: 'valoracion',
          appType: 'virtual',
          psychologistId: 10,
          carePackageId: null,
        },
      ]);

    const pending = await service.scheduleFollowUpValuation(1, {}, 42);
    expect(alerts.notifySchedulingTeam).toHaveBeenCalledWith(99);
    expect(pending).toMatchObject({
      appId: 99,
      appDate: null,
      appState: 'pendiente',
      appKind: 'valoracion',
      psychologistId: 10,
    });

    // When slots exist -> 409 AVAILABILITY_EXISTS
    schedule.findAvailability.mockResolvedValueOnce([
      { date: '2099-05-01', startTime: '09:00:00', endTime: '09:40:00', psychologists: [] },
    ]);
    queryMock
      .mockResolvedValueOnce([finalizedPkg])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ psy_id: 10 }]);

    await expect(service.scheduleFollowUpValuation(1, {}, 42)).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'AVAILABILITY_EXISTS' }),
    });
  });
});
