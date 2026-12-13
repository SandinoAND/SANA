import { BadRequestException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { AppointmentsService } from '../../src/appointments/appointments.service.js';
import { RequesterIdentityConflictError } from '../../src/appointments/appointments.repository.js';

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

function setup() {
  const repository = {
    relationshipExists: vi.fn().mockResolvedValue(true),
    createRequest: vi.fn().mockResolvedValue(42),
    findById: vi.fn(),
    findPsychologists: vi.fn(),
    findSchedulingRecipients: vi.fn().mockResolvedValue([]),
    findPsychologistEmail: vi.fn().mockResolvedValue(null),
    findReferralCandidatePsychologists: vi.fn().mockResolvedValue([]),
    createReferral: vi.fn(),
    findPendingReferrals: vi.fn().mockResolvedValue([]),
    findDependentsByRequester: vi.fn().mockResolvedValue([]),
    findDependentByIdForRequester: vi.fn(),
    createDependentForRequester: vi.fn(),
    createRequestForExistingDependent: vi.fn(),
    discard: vi.fn(),
    cancelByRequester: vi.fn().mockResolvedValue(true),
    discardByRequester: vi.fn().mockResolvedValue(true),
    confirm: vi.fn(),
    updateState: vi.fn().mockResolvedValue(true),
    autoCompleteCarePackage: vi.fn().mockResolvedValue(undefined),
    recordAssignmentHistory: vi.fn().mockResolvedValue(undefined),
  };
  const scheduleService = {
    confirmAppointmentSlot: vi.fn().mockResolvedValue(true),
    assignAppointmentSlot: vi.fn().mockResolvedValue('assigned'),
    checkPsychologistAvailability: vi.fn().mockResolvedValue(true),
    findPublicAvailability: vi.fn().mockResolvedValue([]),
  };
  const emailService = { enqueueEmail: vi.fn().mockResolvedValue(undefined) };
  return {
    service: new AppointmentsService(
      repository as never,
      scheduleService as never,
      emailService as never,
    ),
    repository,
    scheduleService,
    emailService,
  };
}

describe('AppointmentsService.requestAppointment', () => {
  it('rejects a self-request from a minor based on birthdate', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({ requesterBirthdate: '2010-01-01' }) as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'REQUESTER_MUST_BE_ADULT' }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('rejects a dependent who is not a minor', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({
          patientType: 'dependent',
          dependentName: 'Persona adulta',
          dependentIdentityDocument: '87654321',
          dependentBirthdate: '1990-01-01',
          relationshipId: 1,
          dependentTermsAccepted: true,
        }) as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'DEPENDENT_MUST_BE_MINOR' }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('rejects a minor acting as the dependent requester', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({
          requesterBirthdate: '2010-01-01',
          patientType: 'dependent',
          dependentName: 'Menor a cargo',
          dependentIdentityDocument: '87654321',
          dependentBirthdate: '2015-01-01',
          relationshipId: 1,
          dependentTermsAccepted: true,
        }) as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'REQUESTER_MUST_BE_ADULT' }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('validates the complete self request before creating it', async () => {
    const { service, repository, emailService } = setup();

    await expect(
      service.requestAppointment(baseRequest({ appReason: 'Motivo reservado' }) as never),
    ).resolves.toMatchObject({ appId: 42 });
    expect(repository.createRequest).toHaveBeenCalledOnce();
    expect(repository.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        requester: expect.objectContaining({ identityDocument: '10212265698' }),
      }),
    );
    expect(repository.relationshipExists).not.toHaveBeenCalled();
    expect(emailService.enqueueEmail).toHaveBeenCalledOnce();
    expect(emailService.enqueueEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'ana@example.com',
      subject: 'Recibimos tu solicitud de cita #42',
    }));
    expect(emailService.enqueueEmail.mock.calls[0][0].text).not.toContain('Motivo reservado');
  });

  it('sends individual staff alerts with only a reference and scheduling link', async () => {
    const { service, repository, emailService } = setup();
    repository.findSchedulingRecipients.mockResolvedValue(['a@example.org', 'b@example.org']);
    await service.requestAppointment(baseRequest({ appReason: 'Motivo reservado' }) as never);
    expect(repository.findSchedulingRecipients).toHaveBeenCalledWith(42);
    expect(emailService.enqueueEmail).toHaveBeenCalledTimes(3);
    for (const to of ['a@example.org', 'b@example.org']) {
      const alert = emailService.enqueueEmail.mock.calls.find(([email]) => email.to === to)?.[0];
      expect(alert.subject).toContain('#42 pendiente de horario');
      expect(alert.text).toContain('/solicitudes/42');
      expect(JSON.stringify(alert)).not.toMatch(/Motivo reservado|Ana Solicitante|ana@example|10212265698/);
    }
  });

  it('keeps the receipt and other alerts if one staff email fails', async () => {
    const { service, repository, emailService } = setup();
    repository.findSchedulingRecipients.mockResolvedValue(['a@example.org', 'b@example.org']);
    emailService.enqueueEmail.mockRejectedValueOnce(new Error('outbox unavailable'));
    await expect(service.requestAppointment(baseRequest() as never)).resolves.toMatchObject({ appId: 42 });
    expect(repository.createRequest).toHaveBeenCalledOnce();
    for (const to of ['b@example.org', 'ana@example.com']) {
      expect(emailService.enqueueEmail).toHaveBeenCalledWith(expect.objectContaining({ to }));
    }
  });

  it('does not report a lack of slots for a follow-up when slots exist', async () => {
    const { service, repository, scheduleService } = setup();
    scheduleService.findPublicAvailability.mockResolvedValue([{ date: '2099-01-05' }]);
    await service.requestAppointment(baseRequest() as never);
    expect(repository.findSchedulingRecipients).not.toHaveBeenCalled();
  });

  it('does not notify staff when availability lookup fails', async () => {
    const { service, repository, scheduleService } = setup();
    scheduleService.findPublicAvailability.mockRejectedValue(new Error('unavailable'));
    await expect(service.requestAppointment(baseRequest() as never)).rejects.toThrow('unavailable');
    expect(repository.createRequest).not.toHaveBeenCalled();
    expect(repository.findSchedulingRecipients).not.toHaveBeenCalled();
  });

  it('ignores the legacy ideal-date field instead of persisting it', async () => {
    const { service, repository } = setup();

    await service.requestAppointment(
      baseRequest({ appDateIdeal: '2026-10-10T15:00:00.000Z' }) as never,
    );

    const persistedRequest = repository.createRequest.mock.calls[0][0];
    expect(persistedRequest).not.toHaveProperty('appDateIdeal');
  });

  it('confirms a first appointment immediately when a public slot is selected', async () => {
    const { service, repository, emailService } = setup();
    const futureDate = new Date(Date.now() + 86_400_000).toISOString();
    repository.findSchedulingRecipients.mockResolvedValue(['a@example.org']);
    repository.findById.mockResolvedValue({
      appId: 42,
      appDate: futureDate,
      requesterName: 'Ana Solicitante',
      requesterEmail: 'ana@example.com',
      patientName: 'Ana Solicitante',
      psychologistName: 'Psicóloga',
      appType: 'virtual',
    });

    await expect(
      service.requestAppointment(
        baseRequest({ appDate: futureDate }) as never,
      ),
    ).resolves.toMatchObject({
      appId: 42,
      message: 'Tu primera cita quedó asignada y confirmada con éxito.',
    });

    expect(repository.findSchedulingRecipients).not.toHaveBeenCalled();
    expect(repository.createRequest).toHaveBeenCalledWith(expect.objectContaining({
      slot: { appDate: new Date(futureDate), duration: 40 },
    }));
    expect(emailService.enqueueEmail).toHaveBeenCalledWith(expect.objectContaining({
      subject: 'Confirmación de tu cita psicológica - Fundación Dejando Huellas Felices',
    }));
  });

  it('identifies the conflicting field without disclosing personal data', async () => {
    for (const [constraint, field, label] of [
      ['Person_email_uq', 'requesterEmail', 'correo'],
      ['Person_idocument_uq', 'requesterIdentityDocument', 'documento'],
    ]) {
      const { service, repository } = setup();
      repository.createRequest.mockRejectedValue(
        new QueryFailedError('INSERT INTO person', [], {
          ...Object.assign(new Error('duplicate requester'), {
            code: '23505',
            constraint,
          }),
        }),
      );

      await expect(
        service.requestAppointment(baseRequest() as never),
      ).rejects.toMatchObject({
        response: {
          error: 'REQUESTER_ALREADY_REGISTERED',
          errors: { [field]: expect.stringContaining(label) },
        },
        status: 409,
      });
    }
  });

  it('returns a registration conflict when email and identity document resolve to different people', async () => {
    const { service, repository } = setup();
    repository.createRequest.mockRejectedValue(
      new RequesterIdentityConflictError(),
    );

    await expect(
      service.requestAppointment(baseRequest() as never),
    ).rejects.toMatchObject({
      response: {
        error: 'REQUESTER_ALREADY_REGISTERED',
        message: expect.stringContaining('no coinciden'),
      },
      status: 409,
    });
  });

  it('passes the authenticated person ID to associate a request with the signed-in account', async () => {
    const { service, repository } = setup();
    const authenticatedUser = {
      userId: 10,
      personId: 10,
      email: 'employee@example.com',
      name: 'Empleado',
      roles: ['secretario'],
      auth0Subject: 'auth0|employee',
      state: 'activo',
      termsAccepted: true,
    };

    await service.requestAppointment(
      baseRequest() as never,
      authenticatedUser,
    );

    expect(repository.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({ authenticatedPersonId: 10 }),
    );
  });

  it('does not translate unrelated database errors into requester conflicts', async () => {
    const { service, repository } = setup();
    const databaseError = new QueryFailedError('INSERT INTO person', [], {
      ...Object.assign(new Error('duplicate unrelated value'), {
        code: '23505',
        constraint: 'Some_other_unique_constraint',
      }),
    });
    repository.createRequest.mockRejectedValue(databaseError);

    await expect(
      service.requestAppointment(baseRequest() as never),
    ).rejects.toBe(databaseError);
  });

  it('rejects a missing requester birthdate before persistence', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({ requesterBirthdate: undefined }) as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('rejects the request when the requester did not accept the data treatment', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({ requesterTermsAccepted: false }) as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'TERMS_NOT_ACCEPTED' }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('records the acceptance with the request IP and the web channel', async () => {
    const { service, repository } = setup();

    await service.requestAppointment(baseRequest() as never, undefined, '203.0.113.7');

    expect(repository.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        acceptance: { ipAddress: '203.0.113.7', channel: 'web' },
      }),
    );
  });

  it('accepts an explicit web channel from an anonymous requester', async () => {
    const { service, repository } = setup();

    await service.requestAppointment(baseRequest({ channel: 'web' }) as never);

    expect(repository.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        acceptance: { ipAddress: null, channel: 'web' },
      }),
    );
  });

  it.each([
    ['an anonymous requester', undefined],
    ['a consultant', ['consultante']],
    ['a psychologist', ['psicologo']],
  ])('forbids an assisted channel sent by %s', async (_label, roles) => {
    const { service, repository } = setup();
    const authenticatedUser = roles
      ? {
        userId: 11,
        personId: 11,
        email: 'user@example.com',
        name: 'Usuario',
        roles,
        auth0Subject: 'auth0|user',
        state: 'activo',
        termsAccepted: true,
      }
      : undefined;

    await expect(
      service.requestAppointment(
        baseRequest({ channel: 'telefono' }) as never,
        authenticatedUser as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'CHANNEL_NOT_ALLOWED' }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('lets a secretary send an assisted channel without recording another person as accepting', async () => {
    const { service, repository } = setup();
    const secretary = {
      userId: 10,
      personId: 10,
      email: 'secretaria@example.com',
      name: 'Secretaria',
      roles: ['secretario'],
      auth0Subject: 'auth0|secretary',
      state: 'activo',
      termsAccepted: true,
    };

    await service.requestAppointment(
      baseRequest({ channel: 'whatsapp' }) as never,
      secretary,
      '198.51.100.4',
    );

    expect(repository.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        authenticatedPersonId: 10,
        acceptance: { ipAddress: '198.51.100.4', channel: 'web' },
      }),
    );
  });

  it('passes trimmed vulnerabilities for a self request', async () => {
    const { service, repository } = setup();

    await service.requestAppointment(
      baseRequest({ vulnerabilities: ['  Población migrante  ', 'Adulto mayor'] }) as never,
    );

    expect(repository.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        requester: expect.objectContaining({
          vulnerabilities: ['Población migrante', 'Adulto mayor'],
        }),
      }),
    );
  });

  it('rejects blank vulnerabilities with the same rule as the profile', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({ vulnerabilities: ['   '] }) as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'INVALID_VULNERABILITY' }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('rejects vulnerabilities on a request for a dependent', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({
          patientType: 'dependent',
          dependentName: 'Menor a cargo',
          dependentIdentityDocument: '87654321',
          dependentBirthdate: '2015-01-01',
          relationshipId: 1,
          dependentTermsAccepted: true,
          vulnerabilities: ['Población migrante'],
        }) as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error: 'VULNERABILITIES_NOT_ALLOWED_FOR_DEPENDENT',
      }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('does not send vulnerabilities when the requester omits them', async () => {
    const { service, repository } = setup();

    await service.requestAppointment(baseRequest() as never);

    expect(repository.createRequest.mock.calls[0][0].requester.vulnerabilities).toBeUndefined();
  });
});

describe('AppointmentsService assignment lifecycle', () => {
  it('assigns a pending request to a psychologist with registered availability', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById
      .mockResolvedValueOnce({ appId: 42, appState: 'pendiente', requesterId: 10 })
      .mockResolvedValueOnce({ appId: 42, appState: 'asignada', psychologistId: 8 });
    repository.findPsychologists.mockResolvedValue([
      { psyId: 8, name: 'Psicóloga', speciality: 'Infantil', licenseNumber: 1 },
    ]);

    await expect(
      service.assignAppointment(42, {
        psyId: 8,
        appDate: '2026-10-06T09:00:00.000Z',
        appDuration: 40,
      }, 3),
    ).resolves.toMatchObject({ appState: 'asignada' });
    expect(scheduleService.assignAppointmentSlot).toHaveBeenCalledWith({
      appId: 42,
      psychologistId: 8,
      secretaryUserId: 3,
      appDate: new Date('2026-10-06T09:00:00.000Z'),
      duration: 40,
    });

    expect(repository.recordAssignmentHistory).toHaveBeenCalledWith({
      appId: 42,
      oldPsyId: null,
      newPsyId: 8,
      secId: 3,
      reason: null,
    });
  });

  it('defaults duration to 40 minutes when omitted during assignment and rejects non-40 durations', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById
      .mockResolvedValueOnce({ appId: 42, appState: 'pendiente', requesterId: 10 })
      .mockResolvedValueOnce({ appId: 42, appState: 'asignada', psychologistId: 8 });
    repository.findPsychologists.mockResolvedValue([
      { psyId: 8, name: 'Psicóloga', speciality: 'Infantil', licenseNumber: 1 },
    ]);

    await expect(
      service.assignAppointment(42, {
        psyId: 8,
        appDate: '2026-10-06T09:00:00.000Z',
      }, 3),
    ).resolves.toMatchObject({ appState: 'asignada' });
    expect(scheduleService.assignAppointmentSlot).toHaveBeenCalledWith({
      appId: 42,
      psychologistId: 8,
      secretaryUserId: 3,
      appDate: new Date('2026-10-06T09:00:00.000Z'),
      duration: 40,
    });

    repository.findById.mockResolvedValueOnce({ appId: 43, appState: 'pendiente', requesterId: 10 });
    await expect(
      service.assignAppointment(43, {
        psyId: 8,
        appDate: '2026-10-06T09:00:00.000Z',
        appDuration: 60,
      }, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'INVALID_APPOINTMENT_DURATION' }),
    });
  });

  it('allows reassignment of an already assigned request', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById
      .mockResolvedValueOnce({ appId: 42, appState: 'asignada', psychologistId: 8, requesterId: 10 })
      .mockResolvedValueOnce({ appId: 42, appState: 'asignada', psychologistId: 9 });
    repository.findPsychologists.mockResolvedValue([
      { psyId: 9, name: 'Nuevo psicólogo', speciality: 'General', licenseNumber: 2 },
    ]);

    await service.assignAppointment(42, {
      psyId: 9,
      appDate: '2026-10-06T09:00:00.000Z',
      appDuration: 40,
    }, 3);

    expect(scheduleService.assignAppointmentSlot).toHaveBeenCalledWith({
      appId: 42,
      psychologistId: 9,
      secretaryUserId: 3,
      appDate: new Date('2026-10-06T09:00:00.000Z'),
      duration: 40,
    });
    expect(repository.recordAssignmentHistory).toHaveBeenCalledWith({
      appId: 42,
      oldPsyId: 8,
      newPsyId: 9,
      secId: 3,
      reason: null,
    });
  });

  it('rejects assignment to an unavailable psychologist', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'pendiente', requesterId: 10 });
    repository.findPsychologists.mockResolvedValue([]);

    await expect(
      service.assignAppointment(42, {
        psyId: 8,
        appDate: '2026-10-06T09:00:00.000Z',
        appDuration: 40,
      }, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'PSYCHOLOGIST_NOT_AVAILABLE' }),
    });
    expect(scheduleService.assignAppointmentSlot).not.toHaveBeenCalled();
  });

  it('rejects an active psychologist when the selected slot is unavailable', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'pendiente', requesterId: 10 });
    repository.findPsychologists.mockResolvedValue([
      { psyId: 8, name: 'Psicólogo activo', speciality: 'General', licenseNumber: 1 },
    ]);
    scheduleService.assignAppointmentSlot.mockResolvedValue('slot_taken');

    await expect(
      service.assignAppointment(42, {
        psyId: 8,
        appDate: '2026-10-06T09:00:00.000Z',
        appDuration: 40,
      }, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'SCHEDULE_SLOT_TAKEN' }),
    });
    expect(scheduleService.assignAppointmentSlot).toHaveBeenCalled();
  });

  it('discards a request with a reason', async () => {
    const { service, repository } = setup();
    repository.findById
      .mockResolvedValueOnce({ appId: 42, appState: 'pendiente', requesterId: 10 })
      .mockResolvedValueOnce({ appId: 42, appState: 'descartada', appDiscardReason: 'Duplicada' });

    await expect(
      service.discardAppointment(42, { reason: 'Duplicada' }, 3),
    ).resolves.toMatchObject({ appState: 'descartada' });
    expect(repository.discard).toHaveBeenCalledWith(42, 'Duplicada');
  });

  it('confirms a pending request with a psychologist and slot in one action', async () => {
    const { service, repository, scheduleService, emailService } = setup();
    repository.findById
      .mockResolvedValueOnce({ appId: 42, appState: 'pendiente', requesterId: 10 })
      .mockResolvedValueOnce({
        appId: 42,
        appState: 'confirmada',
        requesterId: 10,
        psychologistId: 8,
        requesterName: 'Consultante',
        patientName: 'Paciente',
        requesterEmail: 'patient@example.com',
        appDate: '2026-10-01T10:00:00.000Z',
        appType: 'virtual',
        psychologistName: 'Psicóloga',
      });
    repository.findPsychologists.mockResolvedValue([
      { psyId: 8, name: 'Psicóloga', speciality: 'Infantil', licenseNumber: 1 },
    ]);
    repository.findPsychologistEmail.mockResolvedValue('psychologist@example.com');

    await expect(
      service.confirmAppointment(
        42,
        { psyId: 8, appDate: '2026-10-01T10:00:00.000Z', appDuration: 40 },
        3,
      ),
    ).resolves.toMatchObject({ appState: 'confirmada', psychologistId: 8 });
    expect(scheduleService.confirmAppointmentSlot).toHaveBeenCalledWith({
      appId: 42,
      secretaryUserId: 3,
      psyId: 8,
      appDate: new Date('2026-10-01T10:00:00.000Z'),
      appDuration: 40,
    });
    expect(repository.recordAssignmentHistory).toHaveBeenCalledWith({
      appId: 42,
      oldPsyId: null,
      newPsyId: 8,
      secId: 3,
      reason: null,
    });
    expect(emailService.enqueueEmail).toHaveBeenCalledTimes(2);
    expect(emailService.enqueueEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'patient@example.com',
    }));
    expect(emailService.enqueueEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'psychologist@example.com',
    }));
  });

  it('rejects non-40 durations when confirming a pending appointment, but preserves historical 60-minute assigned appointments', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findPsychologists.mockResolvedValue([
      { psyId: 8, name: 'Psicóloga', speciality: 'Infantil', licenseNumber: 1 },
    ]);

    repository.findById.mockResolvedValueOnce({
      appId: 42,
      appState: 'pendiente',
      requesterId: 10,
    });
    await expect(
      service.confirmAppointment(
        42,
        { psyId: 8, appDate: '2026-10-01T10:00:00.000Z', appDuration: 60 },
        3,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'INVALID_APPOINTMENT_DURATION' }),
    });
    expect(scheduleService.confirmAppointmentSlot).not.toHaveBeenCalled();

    repository.findById
      .mockResolvedValueOnce({
        appId: 43,
        appState: 'asignada',
        requesterId: 10,
        psychologistId: 8,
        appDate: '2026-10-01T10:00:00.000Z',
        appDuration: 60,
      })
      .mockResolvedValueOnce({
        appId: 43,
        appState: 'confirmada',
        requesterId: 10,
        psychologistId: 8,
        appDate: '2026-10-01T10:00:00.000Z',
        appDuration: 60,
      });

    await expect(
      service.confirmAppointment(
        43,
        { psyId: 8, appDate: '2026-10-01T10:00:00.000Z', appDuration: 60 },
        3,
      ),
    ).resolves.toMatchObject({ appState: 'confirmada', appDuration: 60 });
    expect(scheduleService.confirmAppointmentSlot).toHaveBeenCalledWith({
      appId: 43,
      secretaryUserId: 3,
      psyId: 8,
      appDate: new Date('2026-10-01T10:00:00.000Z'),
      appDuration: 60,
    });
  });

  it('rejects confirmation when the selected slot is no longer available', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'pendiente', requesterId: 10 });
    repository.findPsychologists.mockResolvedValue([
      { psyId: 8, name: 'Psicóloga', speciality: 'Infantil', licenseNumber: 1 },
    ]);
    scheduleService.confirmAppointmentSlot.mockResolvedValue(false);

    await expect(
      service.confirmAppointment(
        42,
        { psyId: 8, appDate: '2026-10-01T10:00:00.000Z', appDuration: 40 },
        3,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'SCHEDULE_SLOT_TAKEN' }),
    });
    expect(repository.recordAssignmentHistory).not.toHaveBeenCalled();
  });

  it('prevents assigning an inactive psychologist during confirmation', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'pendiente', requesterId: 10 });
    repository.findPsychologists.mockResolvedValue([]);

    await expect(
      service.confirmAppointment(
        42,
        { psyId: 8, appDate: '2026-10-01T10:00:00.000Z', appDuration: 40 },
        3,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'PSYCHOLOGIST_NOT_AVAILABLE' }),
    });
    expect(scheduleService.confirmAppointmentSlot).not.toHaveBeenCalled();
  });

  it('prevents secretary from managing their own appointment during assignment', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'pendiente', requesterId: 3 });

    await expect(
      service.assignAppointment(42, {
        psyId: 8,
        appDate: '2026-10-06T09:00:00.000Z',
        appDuration: 60,
      }, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'SECRETARY_CANNOT_MANAGE_OWN_APPOINTMENT' }),
    });
  });

  it('prevents psychologist from being assigned to their own appointment', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'pendiente', requesterId: 8 });
    repository.findPsychologists.mockResolvedValue([
      { psyId: 8, name: 'Psicólogo', speciality: 'General', licenseNumber: 1 },
    ]);

    await expect(
      service.assignAppointment(42, {
        psyId: 8,
        appDate: '2026-10-06T09:00:00.000Z',
        appDuration: 60,
      }, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'PSYCHOLOGIST_CANNOT_ATTEND_OWN_APPOINTMENT' }),
    });
  });

  it('prevents secretary from managing their own appointment during confirmation', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'asignada', requesterId: 3, psychologistId: 8 });

    await expect(
      service.confirmAppointment(
        42,
        { psyId: 8, appDate: '2026-10-01T10:00:00.000Z', appDuration: 60 },
        3,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'SECRETARY_CANNOT_MANAGE_OWN_APPOINTMENT' }),
    });
  });

  it('prevents secretary from managing their own appointment during discard', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'pendiente', requesterId: 3 });

    await expect(
      service.discardAppointment(42, { reason: 'Duplicada' }, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'SECRETARY_CANNOT_MANAGE_OWN_APPOINTMENT' }),
    });
  });

  it('prevents secretary from managing their own appointment during status update', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'asignada', requesterId: 3 });

    await expect(
      service.updateStatus(42, { state: 'cancelada' }, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'SECRETARY_CANNOT_MANAGE_OWN_APPOINTMENT' }),
    });
  });

  it('allows the secretary to cancel only a confirmed appointment', async () => {
    const { service, repository } = setup();
    repository.findById
      .mockResolvedValueOnce({ appId: 42, appState: 'confirmada', requesterId: 10 })
      .mockResolvedValueOnce({ appId: 42, appState: 'cancelada', requesterId: 10 });

    await expect(
      service.updateStatus(42, { state: 'cancelada' }, 3),
    ).resolves.toMatchObject({ appState: 'cancelada' });
    expect(repository.updateState).toHaveBeenCalledWith(42, 'cancelada');
  });

  it('does not allow cancelling a pending or provisionally assigned request', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'asignada', requesterId: 10 });

    await expect(
      service.updateStatus(42, { state: 'cancelada' }, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'APPOINTMENT_NOT_CONFIRMED' }),
    });
    expect(repository.updateState).not.toHaveBeenCalled();
  });

  it('does not allow the secretary status endpoint to mark a visit as completed', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({ appId: 42, appState: 'confirmada', requesterId: 10 });

    await expect(
      service.updateStatus(42, { state: 'realizada' } as never, 3),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'INVALID_APPOINTMENT_STATUS_TRANSITION' }),
    });
    expect(repository.updateState).not.toHaveBeenCalled();
  });
});

describe('AppointmentsService.cancelOwnAppointment', () => {
  it('cancels the authenticated requester’s confirmed appointment and notifies participants', async () => {
    const { service, repository, emailService } = setup();
    repository.findById
      .mockResolvedValueOnce({
        appId: 42,
        appState: 'confirmada',
        requesterId: 7,
        requesterEmail: 'requester@example.com',
        psychologistId: 8,
        psychologistName: 'Psicóloga',
        patientName: 'Paciente',
        appDate: '2026-10-20T10:00:00.000Z',
        appType: 'virtual',
      })
      .mockResolvedValueOnce({
        appId: 42,
        appState: 'cancelada',
        requesterId: 7,
        requesterEmail: 'requester@example.com',
        psychologistId: 8,
        psychologistName: 'Psicóloga',
        patientName: 'Paciente',
        appDate: '2026-10-20T10:00:00.000Z',
        appType: 'virtual',
      });
    repository.findPsychologistEmail.mockResolvedValue('psychologist@example.com');

    await expect(service.cancelOwnAppointment(42, 7)).resolves.toMatchObject({
      appId: 42,
      appState: 'cancelada',
    });
    expect(repository.cancelByRequester).toHaveBeenCalledWith(42, 7);
    expect(emailService.enqueueEmail).toHaveBeenCalledTimes(2);
  });

  it('forbids cancelling another requester’s appointment', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({
      appId: 42,
      appState: 'confirmada',
      requesterId: 9,
    });

    await expect(service.cancelOwnAppointment(42, 7)).rejects.toMatchObject({
      response: expect.objectContaining({
        error: 'APPOINTMENT_NOT_REQUESTED_BY_USER',
      }),
    });
    expect(repository.cancelByRequester).not.toHaveBeenCalled();
  });

  it.each(['pendiente', 'asignada'])(
    'withdraws the requester’s unconfirmed appointment in the %s state',
    async (appState) => {
      const { service, repository, emailService } = setup();
      repository.findById
        .mockResolvedValueOnce({
          appId: 42,
          appState,
          requesterId: 7,
        })
        .mockResolvedValueOnce({
          appId: 42,
          appState: 'descartada',
          requesterId: 7,
        });

      await expect(service.cancelOwnAppointment(42, 7)).resolves.toMatchObject({
        appId: 42,
        appState: 'descartada',
      });
      expect(repository.discardByRequester).toHaveBeenCalledWith(42, 7);
      expect(repository.cancelByRequester).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    },
  );

  it.each(['cancelada', 'realizada', 'descartada'])(
    'does not cancel an appointment in the %s state',
    async (appState) => {
      const { service, repository } = setup();
      repository.findById.mockResolvedValue({
        appId: 42,
        appState,
        requesterId: 7,
      });

      await expect(service.cancelOwnAppointment(42, 7)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(repository.discardByRequester).not.toHaveBeenCalled();
      expect(repository.cancelByRequester).not.toHaveBeenCalled();
    },
  );

  it.each([
    { appState: 'pendiente', transition: 'discardByRequester' },
    { appState: 'confirmada', transition: 'cancelByRequester' },
  ])('returns a conflict if a $appState appointment changes state concurrently', async ({
    appState,
  }) => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({
      appId: 42,
      appState,
      requesterId: 7,
    });
    const transition = appState === 'pendiente'
      ? repository.discardByRequester
      : repository.cancelByRequester;
    transition.mockResolvedValue(false);

    await expect(service.cancelOwnAppointment(42, 7)).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'APPOINTMENT_STATE_CHANGED' }),
    });
  });

  describe('Consultant Availability and Slot Selection', () => {
    it('rejects an appointment request with a past appDate', async () => {
      const { service, repository } = setup();

      await expect(
        service.requestAppointment(
          baseRequest({ appDate: '2020-01-01T10:00:00.000Z' }) as never,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'INVALID_APPOINTMENT_DATE' }),
      });
      expect(repository.createRequest).not.toHaveBeenCalled();
    });

    it('creates request and reserves slot when future appDate is supplied', async () => {
      const { service, repository } = setup();
      const futureDate = new Date(Date.now() + 86400000).toISOString();

      const result = await service.requestAppointment(
        baseRequest({ appDate: futureDate }) as never,
      );

      expect(result).toEqual({
        appId: 42,
        message: 'Tu primera cita quedó asignada y confirmada con éxito.',
      });
      expect(repository.createRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          slot: {
            appDate: new Date(futureDate),
            duration: 40,
          },
        }),
      );
    });

    it('delegates public availability search to scheduleService', async () => {
      const { service, scheduleService } = setup();
      const mockSlots = [{ date: '2026-12-01', startTime: '08:00:00', endTime: '09:00:00' }];
      scheduleService.findPublicAvailability.mockResolvedValue(mockSlots);

      const result = await service.findPublicAvailability({
        appointmentStart: '2026-12-01T08:00:00.000Z',
        duration: 60,
        delayHours: 24,
      });

      expect(result).toEqual(mockSlots);
      expect(scheduleService.findPublicAvailability).toHaveBeenCalledWith({
        appointmentStart: '2026-12-01T08:00:00.000Z',
        duration: 60,
        delayHours: 24,
      });
    });
  });
});

describe('AppointmentsService referral flow', () => {
  it('lists eligible referral psychologists excluding the requester and non-assigned callers', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({
      appId: 42,
      appKind: 'valoracion',
      psychologistId: 8,
      requesterId: 15,
    });
    repository.findReferralCandidatePsychologists.mockResolvedValue([
      { psyId: 9, name: 'Dra. Gómez', speciality: 'Clínica', licenseNumber: 101 },
      { psyId: 15, name: 'Dr. Solicitante', speciality: 'Infantil', licenseNumber: 102 },
    ]);

    const list = await service.findReferralPsychologists(42, 8);
    expect(list).toEqual([
      { psyId: 9, name: 'Dra. Gómez', speciality: 'Clínica', licenseNumber: 101 },
    ]);
    expect(repository.findReferralCandidatePsychologists).toHaveBeenCalledWith(42);
  });

  it('forbids listing referral psychologists if caller is not the assigned psychologist', async () => {
    const { service, repository } = setup();
    repository.findById.mockResolvedValue({
      appId: 42,
      appKind: 'valoracion',
      psychologistId: 8,
      requesterId: 15,
    });

    await expect(service.findReferralPsychologists(42, 99)).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'NOT_ASSIGNED_PSYCHOLOGIST' }),
    });
  });

  it('refers a valuation appointment to another active psychologist and creates a referred valuation', async () => {
    const { service, repository } = setup();
    repository.findPsychologists.mockResolvedValue([
      { psyId: 9, name: 'Dra. Gómez', speciality: 'Clínica', licenseNumber: 101 },
    ]);
    repository.createReferral.mockResolvedValue({
      sourceAppId: 42,
      referredAppId: 43,
    });
    repository.findById
      .mockResolvedValueOnce({
        appId: 42,
        appState: 'realizada',
        appKind: 'valoracion',
        psychologistId: 8,
        referredToPsychologistId: 9,
      })
      .mockResolvedValueOnce({
        appId: 43,
        appState: 'remitida',
        appKind: 'valoracion',
        psychologistId: 9,
        referredFromAppId: 42,
      });

    const res = await service.referAppointment(
      42,
      { targetPsychologistId: 9, reason: 'Requiere especialidad clínica' },
      8,
    );

    expect(repository.createReferral).toHaveBeenCalledWith({
      sourceAppId: 42,
      psychologistId: 8,
      targetPsychologistId: 9,
      reason: 'Requiere especialidad clínica',
    });
    expect(res.sourceAppointment.appState).toBe('realizada');
    expect(res.referredAppointment.appState).toBe('remitida');
    expect(res.referredAppointment.psychologistId).toBe(9);
  });

  it('rejects referring an appointment to oneself or creating a referral loop', async () => {
    const { service, repository } = setup();

    await expect(
      service.referAppointment(42, { targetPsychologistId: 8 }, 8),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'CANNOT_REFER_TO_SELF' }),
    });

    repository.findPsychologists.mockResolvedValue([
      { psyId: 7, name: 'Dr. Inicial', speciality: 'General', licenseNumber: 100 },
    ]);
    repository.createReferral.mockRejectedValue(new Error('REFERRAL_LOOP_DETECTED'));

    await expect(
      service.referAppointment(43, { targetPsychologistId: 7 }, 9),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'REFERRAL_LOOP_DETECTED' }),
    });
  });

  it('enforces that a referred appointment in remitida state can only be assigned to its referred psychologist', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById.mockResolvedValue({
      appId: 43,
      appState: 'remitida',
      psychologistId: 9,
      requesterId: 15,
    });

    await expect(
      service.assignAppointment(
        43,
        {
          psyId: 8,
          appDate: '2026-10-10T10:00:00.000Z',
          appDuration: 60,
        },
        3,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'REFERRED_PSYCHOLOGIST_MISMATCH' }),
    });
    expect(scheduleService.assignAppointmentSlot).not.toHaveBeenCalled();
  });

  it('allows secretary to assign schedule and optional modality to a referred appointment', async () => {
    const { service, repository, scheduleService } = setup();
    repository.findById
      .mockResolvedValueOnce({
        appId: 43,
        appState: 'remitida',
        psychologistId: 9,
        requesterId: 15,
      })
      .mockResolvedValueOnce({
        appId: 43,
        appState: 'asignada',
        psychologistId: 9,
        appType: 'presencial',
      });
    repository.findPsychologists.mockResolvedValue([
      { psyId: 9, name: 'Dra. Gómez', speciality: 'Clínica', licenseNumber: 101 },
    ]);

    const res = await service.assignAppointment(
      43,
      {
        psyId: 9,
        appDate: '2026-10-10T10:00:00.000Z',
        appDuration: 40,
        appType: 'presencial',
      },
      3,
    );

    expect(res.appState).toBe('asignada');
    expect(scheduleService.assignAppointmentSlot).toHaveBeenCalledWith({
      appId: 43,
      secretaryUserId: 3,
      psychologistId: 9,
      appDate: new Date('2026-10-10T10:00:00.000Z'),
      duration: 40,
      appType: 'presencial',
    });
  });

  it('lists pending referrals for the secretary', async () => {
    const { service, repository } = setup();
    repository.findPendingReferrals.mockResolvedValue([
      { appId: 43, appState: 'remitida', psychologistId: 9 },
    ]);

    const res = await service.findPendingReferrals('remitida');
    expect(res).toEqual([{ appId: 43, appState: 'remitida', psychologistId: 9 }]);
    expect(repository.findPendingReferrals).toHaveBeenCalledWith('remitida');
  });
});

describe('AppointmentsService dependent management and authenticated dependent requests', () => {
  it('rejects a public dependent request when dependent document equals requester document', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({
          patientType: 'dependent',
          requesterIdentityDocument: '10212265698',
          dependentName: 'Menor',
          dependentIdentityDocument: '10212265698',
          dependentBirthdate: '2016-05-14',
          relationshipId: 1,
          dependentTermsAccepted: true,
        }) as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error: 'DEPENDENT_SAME_DOCUMENT_AS_REQUESTER',
      }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('rejects a public dependent request when dependent birthdate is in the future', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestAppointment(
        baseRequest({
          patientType: 'dependent',
          dependentName: 'Menor Futuro',
          dependentIdentityDocument: '1190001009',
          dependentBirthdate: '2099-05-14',
          relationshipId: 1,
          dependentTermsAccepted: true,
        }) as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error: 'INVALID_DEPENDENT_BIRTHDATE',
      }),
    });
    expect(repository.createRequest).not.toHaveBeenCalled();
  });

  it('maps Dependent_idocument_uq race condition on requestAppointment to 409 ownership conflict', async () => {
    const { service, repository } = setup();
    repository.createRequest.mockRejectedValue(
      new QueryFailedError('INSERT INTO dependents', [], {
        ...Object.assign(new Error('duplicate dependent'), {
          code: '23505',
          constraint: 'Dependent_idocument_uq',
        }),
      }),
    );

    await expect(
      service.requestAppointment(
        baseRequest({
          patientType: 'dependent',
          dependentName: 'Menor',
          dependentIdentityDocument: '1190001001',
          dependentBirthdate: '2016-05-14',
          relationshipId: 1,
          dependentTermsAccepted: true,
        }) as never,
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        error: 'DEPENDENT_BELONGS_TO_ANOTHER_REQUESTER',
      }),
    });
  });

  it('lists registered dependents for the authenticated requester', async () => {
    const { service, repository } = setup();
    const expected = [{ depId: 1, name: 'Samuel' }];
    repository.findDependentsByRequester.mockResolvedValue(expected);

    await expect(service.findMyDependents(13)).resolves.toEqual(expected);
    expect(repository.findDependentsByRequester).toHaveBeenCalledWith(13);
  });

  it('registers a valid minor dependent for the authenticated requester', async () => {
    const { service, repository } = setup();
    repository.createDependentForRequester.mockResolvedValue(9);
    const createdDependent = {
      depId: 9,
      name: 'Samuel Esteban',
      identityDocument: '1190001009',
      birthdate: '2016-05-14',
      gender: 'M',
      relationshipId: 1,
      relationshipDescription: 'madre',
      assignedAt: '2026-11-27T00:00:00.000Z',
      eligibility: {
        isMinor: true,
        hasPriorAppointments: false,
        hasOpenValuation: false,
        carePackageState: null,
        canRequestValuation: true,
        canSelectFirstSlot: true,
        blockingReason: null,
      },
    };
    repository.findDependentByIdForRequester.mockResolvedValue(createdDependent);

    const res = await service.registerDependent(
      {
        name: '  Samuel Esteban  ',
        identityDocument: '1190001009',
        birthdate: '2016-05-14',
        gender: 'M',
        relationshipId: 1,
      },
      13,
    );

    expect(res).toEqual(createdDependent);
    expect(repository.createDependentForRequester).toHaveBeenCalledWith({
      requesterId: 13,
      name: 'Samuel Esteban',
      identityDocument: '1190001009',
      birthdate: '2016-05-14',
      gender: 'M',
      relationshipId: 1,
    });
  });

  it('rejects registering an adult as a dependent', async () => {
    const { service, repository } = setup();

    await expect(
      service.registerDependent(
        {
          name: 'Adulto',
          identityDocument: '1190001009',
          birthdate: '1990-01-01',
          relationshipId: 1,
        },
        13,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'DEPENDENT_MUST_BE_MINOR' }),
    });
    expect(repository.createDependentForRequester).not.toHaveBeenCalled();
  });

  it('rejects registering a dependent with an invalid relationshipId', async () => {
    const { service, repository } = setup();
    repository.relationshipExists.mockResolvedValue(false);

    await expect(
      service.registerDependent(
        {
          name: 'Menor',
          identityDocument: '1190001009',
          birthdate: '2016-05-14',
          relationshipId: 999,
        },
        13,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'INVALID_RELATIONSHIP' }),
    });
    expect(repository.createDependentForRequester).not.toHaveBeenCalled();
  });

  it('rejects authenticated dependent appointment request without dependent consent', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestDependentAppointment(
        5,
        { appType: 'virtual', dependentTermsAccepted: false },
        { personId: 13 } as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'DEPENDENT_TERMS_NOT_ACCEPTED' }),
    });
    expect(repository.createRequestForExistingDependent).not.toHaveBeenCalled();
  });

  it('rejects authenticated dependent appointment request with a past appDate', async () => {
    const { service, repository } = setup();

    await expect(
      service.requestDependentAppointment(
        5,
        {
          appType: 'virtual',
          appDate: '2020-01-01T10:00:00.000Z',
          dependentTermsAccepted: true,
        },
        { personId: 13 } as never,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'INVALID_APPOINTMENT_DATE' }),
    });
    expect(repository.createRequestForExistingDependent).not.toHaveBeenCalled();
  });

  it('creates a pending dependent valuation without slot and emails the guardian', async () => {
    const { service, repository, emailService } = setup();
    repository.findSchedulingRecipients.mockResolvedValue(['staff@example.org']);
    repository.createRequestForExistingDependent.mockResolvedValue({
      appId: 88,
      requesterName: 'María López',
      requesterEmail: 'maria@example.com',
      dependentName: 'Samuel López',
    });

    const res = await service.requestDependentAppointment(
      5,
      {
        appType: 'virtual',
        appReason: 'Seguimiento emocional',
        dependentTermsAccepted: true,
      },
      { personId: 13 } as never,
      '203.0.113.9',
    );

    expect(res).toEqual({
      appId: 88,
      message:
        'Tu solicitud quedó pendiente de horario. Asistencia administrativa te contactará para coordinar la fecha y la hora.',
    });
    expect(repository.createRequestForExistingDependent).toHaveBeenCalledWith({
      requesterId: 13,
      depId: 5,
      appType: 'virtual',
      appReason: 'Seguimiento emocional',
      dependentTermsAccepted: true,
      acceptance: { ipAddress: '203.0.113.9', channel: 'web' },
      slot: null,
    });
    expect(emailService.enqueueEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'maria@example.com',
        subject: 'Recibimos tu solicitud de cita #88',
      }),
    );
    expect(emailService.enqueueEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'maria@example.com', text: expect.stringContaining('Samuel López'),
    }));
    expect(emailService.enqueueEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'staff@example.org', text: expect.stringContaining('/solicitudes/88'),
    }));
    expect(emailService.enqueueEmail.mock.calls[0][0].text).not.toContain('Samuel López');
  });

  it('auto-confirms a first dependent valuation with slot and sends confirmation notification', async () => {
    const { service, repository, emailService } = setup();
    const futureDate = '2099-05-01T14:00:00.000Z';
    repository.createRequestForExistingDependent.mockResolvedValue({
      appId: 89,
      requesterName: 'María López',
      requesterEmail: 'maria@example.com',
      dependentName: 'Samuel López',
    });
    repository.findById.mockResolvedValue({
      appId: 89,
      appDate: futureDate,
      requesterName: 'María López',
      requesterEmail: 'maria@example.com',
      patientName: 'Samuel López',
      psychologistName: 'Dra. Laura',
      psychologistId: 5,
      appType: 'presencial',
    });

    const res = await service.requestDependentAppointment(
      5,
      {
        appType: 'presencial',
        appDate: futureDate,
        dependentTermsAccepted: true,
      },
      { personId: 13 } as never,
      '203.0.113.9',
    );

    expect(res).toEqual({
      appId: 89,
      message: 'Tu primera cita quedó asignada y confirmada con éxito.',
    });
    expect(repository.createRequestForExistingDependent).toHaveBeenCalledWith(
      expect.objectContaining({
        slot: { appDate: new Date(futureDate), duration: 40 },
      }),
    );
    expect(emailService.enqueueEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'maria@example.com',
        subject: 'Confirmación de tu cita psicológica - Fundación Dejando Huellas Felices',
      }),
    );
  });
});

describe('AppointmentsService attendance timing validations', () => {
  const scheduledStartIso = '2026-10-06T14:00:00.000Z';
  const scheduledStartMs = Date.parse(scheduledStartIso);

  it('rejects markAsCompleted before the scheduled start time or when appDate is missing', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(scheduledStartMs - 1);
      const { service, repository } = setup();
      repository.findById.mockResolvedValue({
        appId: 42,
        appState: 'confirmada',
        psychologistId: 8,
        appDate: scheduledStartIso,
      });

      await expect(service.markAsCompleted(42, 8)).rejects.toMatchObject({
        status: 400,
        response: expect.objectContaining({ error: 'APPOINTMENT_NOT_STARTED_YET' }),
      });
      expect(repository.updateState).not.toHaveBeenCalled();

      repository.findById.mockResolvedValueOnce({
        appId: 43,
        appState: 'confirmada',
        psychologistId: 8,
        appDate: null,
      });
      await expect(service.markAsCompleted(43, 8)).rejects.toMatchObject({
        status: 400,
        response: expect.objectContaining({ error: 'APPOINTMENT_NOT_STARTED_YET' }),
      });
      expect(repository.updateState).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('allows markAsCompleted at the exact scheduled start time and afterwards', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(scheduledStartMs);
      const { service, repository } = setup();
      repository.findById
        .mockResolvedValueOnce({
          appId: 42,
          appState: 'confirmada',
          psychologistId: 8,
          appDate: scheduledStartIso,
        })
        .mockResolvedValueOnce({
          appId: 42,
          appState: 'realizada',
          psychologistId: 8,
          appDate: scheduledStartIso,
        });

      await expect(service.markAsCompleted(42, 8)).resolves.toMatchObject({
        appId: 42,
        appState: 'realizada',
      });
      expect(repository.updateState).toHaveBeenCalledWith(42, 'realizada');
      expect(repository.autoCompleteCarePackage).toHaveBeenCalledWith(42);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects markAsNoShow before 15 full minutes have elapsed since scheduled start', async () => {
    vi.useFakeTimers();
    try {
      const { service, repository } = setup();
      repository.findById.mockResolvedValue({
        appId: 42,
        appState: 'confirmada',
        psychologistId: 8,
        appDate: scheduledStartIso,
      });

      for (const offsetMs of [-60_000, 0, 14 * 60_000, 15 * 60_000 - 1]) {
        vi.setSystemTime(scheduledStartMs + offsetMs);
        await expect(service.markAsNoShow(42, 8)).rejects.toMatchObject({
          status: 400,
          response: expect.objectContaining({ error: 'NO_SHOW_TOO_EARLY' }),
        });
      }
      expect(repository.updateState).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('allows markAsNoShow at exactly 15 minutes after start and without upper time limit', async () => {
    vi.useFakeTimers();
    try {
      for (const offsetMs of [15 * 60_000, 40 * 60_000, 24 * 60 * 60_000]) {
        vi.setSystemTime(scheduledStartMs + offsetMs);
        const { service, repository } = setup();
        repository.findById
          .mockResolvedValueOnce({
            appId: 42,
            appState: 'confirmada',
            psychologistId: 8,
            appDate: scheduledStartIso,
          })
          .mockResolvedValueOnce({
            appId: 42,
            appState: 'no_asistio',
            psychologistId: 8,
            appDate: scheduledStartIso,
          });

        await expect(service.markAsNoShow(42, 8)).resolves.toMatchObject({
          appId: 42,
          appState: 'no_asistio',
        });
        expect(repository.updateState).toHaveBeenCalledWith(42, 'no_asistio');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('enforces the 15-minute no-show rule for secretary updateStatus while still allowing early cancellation', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(scheduledStartMs + 14 * 60_000);
      const { service, repository } = setup();
      repository.findById.mockResolvedValueOnce({
        appId: 42,
        appState: 'confirmada',
        requesterId: 10,
        appDate: scheduledStartIso,
      });

      await expect(
        service.updateStatus(42, { state: 'no_asistio' }, 3),
      ).rejects.toMatchObject({
        status: 400,
        response: expect.objectContaining({ error: 'NO_SHOW_TOO_EARLY' }),
      });
      expect(repository.updateState).not.toHaveBeenCalled();

      // Early cancellation must still be allowed before the appointment starts
      vi.setSystemTime(scheduledStartMs - 60 * 60_000);
      repository.findById
        .mockResolvedValueOnce({
          appId: 42,
          appState: 'confirmada',
          requesterId: 10,
          appDate: scheduledStartIso,
        })
        .mockResolvedValueOnce({
          appId: 42,
          appState: 'cancelada',
          requesterId: 10,
          appDate: scheduledStartIso,
        });

      await expect(
        service.updateStatus(42, { state: 'cancelada' }, 3),
      ).resolves.toMatchObject({ appState: 'cancelada' });
      expect(repository.updateState).toHaveBeenCalledWith(42, 'cancelada');

      // Secretary no_asistio succeeds at >= 15 minutes after start
      vi.setSystemTime(scheduledStartMs + 15 * 60_000);
      repository.findById
        .mockResolvedValueOnce({
          appId: 43,
          appState: 'confirmada',
          requesterId: 10,
          appDate: scheduledStartIso,
        })
        .mockResolvedValueOnce({
          appId: 43,
          appState: 'no_asistio',
          requesterId: 10,
          appDate: scheduledStartIso,
        });

      await expect(
        service.updateStatus(43, { state: 'no_asistio' }, 3),
      ).resolves.toMatchObject({ appState: 'no_asistio' });
      expect(repository.updateState).toHaveBeenCalledWith(43, 'no_asistio');
    } finally {
      vi.useRealTimers();
    }
  });

  it('maps APPOINTMENT_NOT_STARTED_YET from createReferral to BadRequestException', async () => {
    const { service, repository } = setup();
    repository.findPsychologists.mockResolvedValue([
      { psyId: 9, name: 'Dra. Gómez', speciality: 'Clínica', licenseNumber: 101 },
    ]);
    repository.createReferral.mockRejectedValue(new Error('APPOINTMENT_NOT_STARTED_YET'));

    await expect(
      service.referAppointment(42, { targetPsychologistId: 9 }, 8),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ error: 'APPOINTMENT_NOT_STARTED_YET' }),
    });
  });
});
