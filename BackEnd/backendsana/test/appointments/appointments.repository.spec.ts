import { describe, expect, it, vi } from 'vitest';
import { AppointmentsRepository } from '../../src/appointments/appointments.repository.js';

/**
 * Creates a mock requester object for testing purposes.
 * @returns A mock requester object with default values.
 */
function requester() {
  return {
    name: 'Nuevo nombre no debe reemplazarlo',
    cardType: 'CC',
    identityDocument: '10212265698',
    contactNumber: '3001234567',
    email: 'nuevo@example.com',
    birthdate: '1990-01-01',
    gender: 'F',
    termsAccepted: true,
  };
}

function createTransactionalRepository() {
  const manager = { query: vi.fn() };
  const dataSource = { query: vi.fn(), transaction: vi.fn() };
  dataSource.transaction.mockImplementation(async (callback) => callback(manager));

  return {
    repository: new AppointmentsRepository(dataSource as never),
    manager,
    dataSource,
  };
}

describe('AppointmentsRepository.findByRequester', () => {
  it('limits consultant appointment results to their person ID', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const repository = new AppointmentsRepository({
      query,
    } as never);

    await expect(repository.findByRequester(42)).resolves.toEqual([]);

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE a.req_id = $1'),
      [42],
    );
    expect(query.mock.calls[0][0]).toContain('a.app_patient_dependent_id AS "patientDependentId"');
    expect(query.mock.calls[0][0]).not.toContain('app_reason');
    expect(query.mock.calls[0][0]).not.toContain('WHERE a.app_state');
  });
});

describe('AppointmentsRepository.createRequest', () => {
  it('persists the complete request in one transaction', async () => {
    const { repository, manager, dataSource } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: '10212265698',
        matches_identity_document: true,
        matches_email: true,
        has_user: false,
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]) // active care_packages check
      .mockResolvedValueOnce([]) // finalized care_packages check
      .mockResolvedValueOnce([{ app_id: 42 }])
      .mockResolvedValueOnce([{ pd_id: 1 }]) // data_treatment policy
      .mockResolvedValueOnce([{ pd_id: 2 }]) // dependent_consent policy (not used for self)
      .mockResolvedValueOnce([{ pd_id: 5 }]) // privacy_policy
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await expect(
      repository.createRequest({
        requester: requester(),
        dependent: null,
        appType: 'virtual',
        appReason: null,
      }),
    ).resolves.toBe(42);

    expect(dataSource.transaction).toHaveBeenCalledOnce();
    expect(manager.query).toHaveBeenCalledTimes(10);
    expect(manager.query.mock.calls[4][0]).toContain("'pendiente'");
  });

  it('records data treatment and privacy policy with the IP and web channel', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: '10212265698',
        matches_identity_document: true,
        matches_email: true,
        has_user: false,
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]) // active care_packages check
      .mockResolvedValueOnce([]) // finalized care_packages check
      .mockResolvedValueOnce([{ app_id: 42 }])
      .mockResolvedValueOnce([{ pd_id: 1 }])
      .mockResolvedValueOnce([{ pd_id: 2 }])
      .mockResolvedValueOnce([{ pd_id: 5 }])
      .mockResolvedValue([]);

    await repository.createRequest({
      requester: requester(),
      dependent: null,
      appType: 'virtual',
      appReason: null,
      acceptance: { ipAddress: '203.0.113.7', channel: 'web' },
    });

    expect(manager.query.mock.calls[7][1]).toEqual(['privacy_policy']);
    const inserts = manager.query.mock.calls.filter(([sql]) =>
      String(sql).includes('INSERT INTO policy_acceptance'),
    );
    expect(inserts.map(([, values]) => values)).toEqual([
      [7, null, 1, 42, '203.0.113.7', 'web', null],
      [7, null, 5, 42, '203.0.113.7', 'web', null],
    ]);
    expect(inserts[0][0]).toContain('pa_ip_address, pa_channel, pa_registered_by');
  });

  it('records dependent consent for the minor and privacy policy for the guardian', async () => {
    const { repository, manager } = createTransactionalRepository();
    const policyIds: Record<string, number> = {
      data_treatment: 1,
      dependent_consent: 2,
      privacy_policy: 5,
    };
    manager.query.mockImplementation(async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM person p')) {
        return [{
          per_id: 7,
          identity_document: '10212265698',
          matches_identity_document: true,
          matches_email: true,
          has_user: false,
        }];
      }
      if (sql.includes('INSERT INTO appointments')) return [{ app_id: 42 }];
      if (sql.includes('FROM policy_documents')) {
        return [{ pd_id: policyIds[String(values?.[0])] }];
      }
      return [];
    });
    const upsertDependent = vi.spyOn(repository, 'upsertDependent').mockResolvedValue(30);

    await repository.createRequest({
      requester: requester(),
      dependent: {
        name: 'Menor',
        identityDocument: '1100223344',
        birthdate: '2015-05-05',
        termsAccepted: true,
        relationshipId: 1,
      },
      appType: 'virtual',
      appReason: null,
      acceptance: { ipAddress: '203.0.113.7', channel: 'web' },
    });

    expect(upsertDependent).toHaveBeenCalledOnce();
    const inserts = manager.query.mock.calls
      .filter(([sql]) => String(sql).includes('INSERT INTO policy_acceptance'))
      .map(([, values]) => values);
    expect(inserts).toEqual([
      [7, null, 1, 42, '203.0.113.7', 'web', null],
      [7, null, 5, 42, '203.0.113.7', 'web', null],
      [7, 30, 2, 42, '203.0.113.7', 'web', null],
    ]);
  });

  it('stores the requester vulnerabilities in person when they are provided', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: '10212265698',
        matches_identity_document: true,
        matches_email: true,
        has_user: false,
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]) // active care_packages check
      .mockResolvedValueOnce([]) // finalized care_packages check
      .mockResolvedValueOnce([{ app_id: 42 }])
      .mockResolvedValue([]);

    await repository.createRequest({
      requester: { ...requester(), vulnerabilities: ['Población migrante'] },
      dependent: null,
      appType: 'virtual',
      appReason: null,
    });

    expect(manager.query.mock.calls[2][0]).toContain('SET per_vulnerabilities = $2::text[]');
    expect(manager.query.mock.calls[2][1]).toEqual([7, ['Población migrante']]);
  });

  it('does not touch person vulnerabilities when they are not provided', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: '10212265698',
        matches_identity_document: true,
        matches_email: true,
        has_user: false,
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]) // active care_packages check
      .mockResolvedValueOnce([]) // finalized care_packages check
      .mockResolvedValueOnce([{ app_id: 42 }])
      .mockResolvedValue([]);

    await repository.createRequest({
      requester: requester(),
      dependent: null,
      appType: 'virtual',
      appReason: null,
    });

    expect(
      manager.query.mock.calls.some(([sql]) => String(sql).includes('per_vulnerabilities')),
    ).toBe(false);
  });
});

describe('AppointmentsRepository.upsertRequester', () => {
  it('rejects an anonymous request that only matches an existing email', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: null,
        matches_identity_document: false,
        matches_email: true,
        has_user: false,
      }]);

    await expect(
      repository.upsertRequester(requester(), manager as never),
    ).rejects.toMatchObject({ name: 'RequesterIdentityConflictError', reason: 'email' });

    expect(manager.query.mock.calls[0][0]).toContain('lower(p.per_email) = lower($2)');
    expect(manager.query).toHaveBeenCalledOnce();
  });

  it('reuses an unclaimed person only when both email and document match', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: '10212265698',
        matches_identity_document: true,
        matches_email: true,
        has_user: false,
      }])
      .mockResolvedValueOnce([]);

    await expect(
      repository.upsertRequester(requester(), manager as never),
    ).resolves.toBe(7);
    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(manager.query.mock.calls[1][0]).toContain('SET pr_active = true');
  });

  it('does not associate an email with a different existing identity document', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([{
      per_id: 7,
      identity_document: '9988776655',
      matches_identity_document: false,
      matches_email: true,
      has_user: false,
    }]);

    await expect(
      repository.upsertRequester(requester(), manager as never),
    ).rejects.toMatchObject({
      name: 'RequesterIdentityConflictError',
    });
    expect(manager.query).toHaveBeenCalledOnce();
  });

  it('rejects anonymous requests that match an Auth0-linked person', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([{
      per_id: 7,
      identity_document: '10212265698',
      matches_identity_document: true,
      matches_email: true,
      has_user: true,
    }]);

    await expect(
      repository.upsertRequester(requester(), manager as never),
    ).rejects.toMatchObject({
      name: 'RequesterIdentityConflictError',
    });
    expect(manager.query).toHaveBeenCalledOnce();
  });

  it('uses the authenticated person instead of looking up the submitted email', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        identity_document: null,
        matches_identity_document: null,
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]) // active care_packages check
      .mockResolvedValueOnce([]) // finalized care_packages check
      .mockResolvedValueOnce([{ app_id: 42 }])
      .mockResolvedValueOnce([{ pd_id: 1 }])
      .mockResolvedValueOnce([{ pd_id: 2 }])
      .mockResolvedValueOnce([{ pd_id: 5 }])
      .mockResolvedValue([]);

    await expect(
      repository.createRequest({
        requester: requester(),
        dependent: null,
        appType: 'virtual',
        appReason: null,
        authenticatedPersonId: 7,
      }),
    ).resolves.toBe(42);

    expect(manager.query.mock.calls[0][0]).toContain('WHERE per_id = $1');
    expect(manager.query.mock.calls[0][1]).toEqual([7, '10212265698']);
    expect(manager.query.mock.calls[1][0]).toContain(
      'per_identity_document = COALESCE(per_identity_document, $2::bigint)',
    );
    expect(manager.query.mock.calls[2][0]).toContain('SET pr_active = true');
    expect(manager.query.mock.calls[5][0]).toContain('INSERT INTO appointments');
  });
});

describe('AppointmentsRepository.findPatientPsychologistHistory', () => {
  it('resolves self or dependent identity from the selected appointment and counts completed appointments only', async () => {
    const dataSource = { query: vi.fn().mockResolvedValue([]) };
    const repository = new AppointmentsRepository(dataSource as never);

    await repository.findPatientPsychologistHistory(42);

    const [sql, params] = dataSource.query.mock.calls[0] as [string, number[]];
    expect(params).toEqual([42]);
    expect(sql).toContain('WHERE app_id = $1');
    expect(sql).toContain('target.app_patient_dependent_id IS NOT NULL');
    expect(sql).toContain('a.app_patient_dependent_id = target.app_patient_dependent_id');
    expect(sql).toContain('a.app_patient_person_id = target.app_patient_person_id');
    expect(sql).toContain("a.app_state = 'realizada'");
    expect(sql).not.toContain("'confirmada', 'asignada'");
    expect(sql).toMatch(/LAG\(psy_id\)\s+OVER\s*\(ORDER BY app_date, app_id\)/);
    expect(sql).toContain('GROUP BY psy_id, streak_group');
  });
});

describe('AppointmentsRepository.updateState', () => {
  it('cancels the appointment and releases its occupancy in one transaction', async () => {
    const { repository, manager, dataSource } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([{ app_id: 42 }]).mockResolvedValueOnce([]);

    await expect(repository.updateState(42, 'cancelada')).resolves.toBe(true);

    expect(dataSource.transaction).toHaveBeenCalledOnce();
    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(manager.query.mock.calls[0][0]).toContain("app_state = 'confirmada'");
    expect(manager.query.mock.calls[0][0]).toContain('RETURNING app_id');
    expect(manager.query.mock.calls[0][1]).toEqual(['cancelada', 42]);
    expect(manager.query.mock.calls[1][0]).toContain(
      'DELETE FROM schedule_occupancy WHERE app_id = $1',
    );
    expect(manager.query.mock.calls[1][1]).toEqual([42]);
  });

  it('keeps occupancy when the appointment is marked as completed', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValue([{ app_id: 42 }]);

    await expect(repository.updateState(42, 'realizada')).resolves.toBe(true);

    expect(manager.query).toHaveBeenCalledOnce();
    expect(manager.query.mock.calls[0][1]).toEqual(['realizada', 42]);
  });

  it('does not release occupancy if the appointment is no longer confirmed', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValue([]);

    await expect(repository.updateState(42, 'cancelada')).resolves.toBe(false);
    expect(manager.query).toHaveBeenCalledOnce();
  });
});

describe('AppointmentsRepository.cancelByRequester', () => {
  it("cancels only the requester's confirmed appointment and releases occupancy in one transaction", async () => {
    const { repository, manager, dataSource } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([{ app_id: 42 }]).mockResolvedValueOnce([]);

    await expect(repository.cancelByRequester(42, 7)).resolves.toBe(true);

    expect(dataSource.transaction).toHaveBeenCalledOnce();
    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(manager.query.mock.calls[0][0]).toContain('req_id = $2');
    expect(manager.query.mock.calls[0][0]).toContain("app_state = 'confirmada'");
    expect(manager.query.mock.calls[0][1]).toEqual([42, 7]);
    expect(manager.query.mock.calls[1][0]).toContain(
      'DELETE FROM schedule_occupancy WHERE app_id = $1',
    );
    expect(manager.query.mock.calls[1][1]).toEqual([42]);
  });

  it('does not release occupancy when the appointment was not transitioned', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValue([]);

    await expect(repository.cancelByRequester(42, 7)).resolves.toBe(false);
    expect(manager.query).toHaveBeenCalledOnce();
  });
});

describe('AppointmentsRepository.discardByRequester', () => {
  it('discards only the requester’s unconfirmed appointment and releases occupancy transactionally', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([{ app_id: 42 }]).mockResolvedValueOnce([]);

    await expect(repository.discardByRequester(42, 7)).resolves.toBe(true);

    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(manager.query.mock.calls[0][0]).toContain('req_id = $2');
    expect(manager.query.mock.calls[0][0]).toContain(
      "app_state IN ('pendiente', 'remitida', 'asignada')",
    );
    expect(manager.query.mock.calls[0][0]).toContain(
      "app_discard_reason = 'Solicitud retirada por el consultante'",
    );
    expect(manager.query.mock.calls[0][1]).toEqual([42, 7]);
    expect(manager.query.mock.calls[1][0]).toContain(
      'DELETE FROM schedule_occupancy WHERE app_id = $1',
    );
    expect(manager.query.mock.calls[1][1]).toEqual([42]);
  });

  it('does not release occupancy if the unconfirmed request was not withdrawn', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValue([]);

    await expect(repository.discardByRequester(42, 7)).resolves.toBe(false);
    expect(manager.query).toHaveBeenCalledOnce();
  });
});

describe('AppointmentsRepository.discard', () => {
  it('discards the request and releases its occupancy in one transaction', async () => {
    const { repository, manager, dataSource } = createTransactionalRepository();
    manager.query.mockResolvedValue({ rowCount: 1 });

    await repository.discard(42, 'Duplicada');

    expect(dataSource.transaction).toHaveBeenCalledOnce();
    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(manager.query.mock.calls[0][0]).toContain("app_state = 'descartada'");
    expect(manager.query.mock.calls[0][1]).toEqual(['Duplicada', 42]);
    expect(manager.query.mock.calls[1][0]).toContain(
      'DELETE FROM schedule_occupancy WHERE app_id = $1',
    );
    expect(manager.query.mock.calls[1][1]).toEqual([42]);
  });
});

describe('AppointmentsRepository.createReferral', () => {
  it('marks source valuation as realizada, creates new remitida valuation, and prevents referral loops', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([
        {
          app_id: 10,
          app_state: 'confirmada',
          app_kind: 'valoracion',
          app_type: 'virtual',
          app_date: new Date(Date.now() - 5 * 60_000),
          app_reason: 'Ansiedad',
          psy_id: 8,
          req_id: 50,
          app_patient_person_id: 50,
          app_patient_dependent_id: null,
          app_referred_to_psy_id: null,
        },
      ])
      .mockResolvedValueOnce([]) // existingReferredChild
      .mockResolvedValueOnce([]) // existingPackage
      .mockResolvedValueOnce([]) // activePackage
      .mockResolvedValueOnce([{ psy_id: 7 }, { psy_id: 8 }]) // referral chain psychologists (7 -> 8)
      .mockResolvedValueOnce([]) // update source appointment
      .mockResolvedValueOnce([{ app_id: 11 }]); // insert referred appointment

    const res = await repository.createReferral({
      sourceAppId: 10,
      psychologistId: 8,
      targetPsychologistId: 9,
      reason: 'Remisión a especialista',
    });

    expect(res).toEqual({ sourceAppId: 10, referredAppId: 11 });
    expect(manager.query.mock.calls[5][0]).toContain("SET app_state = 'realizada'");
    expect(manager.query.mock.calls[5][1]).toEqual([9, 'Remisión a especialista', 10]);
    expect(manager.query.mock.calls[6][0]).toContain("'remitida', 'valoracion'");
    expect(manager.query.mock.calls[6][1]).toEqual([
      50,
      50,
      null,
      9,
      'virtual',
      'Ansiedad',
      10,
      'Remisión a especialista',
    ]);
  });

  it('throws REFERRAL_LOOP_DETECTED when target psychologist is already in the referral chain', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([
        {
          app_id: 10,
          app_state: 'realizada',
          app_kind: 'valoracion',
          app_type: 'virtual',
          app_reason: 'Ansiedad',
          psy_id: 8,
          req_id: 50,
          app_patient_person_id: 50,
          app_patient_dependent_id: null,
          app_referred_to_psy_id: null,
        },
      ])
      .mockResolvedValueOnce([]) // existingReferredChild
      .mockResolvedValueOnce([]) // existingPackage
      .mockResolvedValueOnce([]) // activePackage
      .mockResolvedValueOnce([{ psy_id: 7 }, { psy_id: 8 }]); // chain contains 7 (original) and 8 (current)

    await expect(
      repository.createReferral({
        sourceAppId: 10,
        psychologistId: 8,
        targetPsychologistId: 7, // attempting to refer back to psychologist 7
        reason: 'Intento de bucle',
      }),
    ).rejects.toThrow('REFERRAL_LOOP_DETECTED');
  });

  it('throws APPOINTMENT_NOT_STARTED_YET when trying to refer a confirmed valuation before its scheduled start', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([
      {
        app_id: 10,
        app_state: 'confirmada',
        app_kind: 'valoracion',
        app_type: 'virtual',
        app_date: new Date(Date.now() + 30 * 60_000),
        app_reason: 'Ansiedad',
        psy_id: 8,
        req_id: 50,
        app_patient_person_id: 50,
        app_patient_dependent_id: null,
        app_referred_to_psy_id: null,
      },
    ]);

    await expect(
      repository.createReferral({
        sourceAppId: 10,
        psychologistId: 8,
        targetPsychologistId: 9,
        reason: 'Remisión anticipada',
      }),
    ).rejects.toThrow('APPOINTMENT_NOT_STARTED_YET');

    expect(manager.query).toHaveBeenCalledTimes(1);
  });
});

describe('AppointmentsRepository dependent ownership, eligibility, and requests', () => {
  it('blocks general valuation requests when the patient has a suggested care package', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: '10212265698',
        matches_identity_document: true,
        matches_email: true,
        has_user: false,
      }])
      .mockResolvedValueOnce([]) // ensureRequesterRole
      .mockResolvedValueOnce([{ cp_id: 3, cp_state: 'sugerido' }]); // care_packages check

    await expect(
      repository.createRequest({
        requester: requester(),
        dependent: null,
        appType: 'virtual',
        appReason: null,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'SUGGESTED_CARE_PACKAGE_PENDING' }),
    });
  });

  it('blocks general valuation requests when the patient already has an open valuation', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: '10212265698',
        matches_identity_document: true,
        matches_email: true,
        has_user: false,
      }])
      .mockResolvedValueOnce([]) // ensureRequesterRole
      .mockResolvedValueOnce([]) // care_packages check
      .mockResolvedValueOnce([{ app_id: 91 }]); // open valuation check

    await expect(
      repository.createRequest({
        requester: requester(),
        dependent: null,
        appType: 'virtual',
        appReason: null,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'VALUATION_ALREADY_IN_PROGRESS' }),
    });
  });

  it('prevents linking a dependent document that already belongs to another guardian', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([{ dep_id: 30, req_id: 99 }]);

    await expect(
      repository.upsertDependent(
        {
          name: 'Menor',
          identityDocument: '1190001001',
          birthdate: '2016-05-14',
          termsAccepted: true,
        },
        13,
        manager as never,
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        error: 'DEPENDENT_BELONGS_TO_ANOTHER_REQUESTER',
      }),
    });
  });

  it('reuses an existing dependent in upsertDependent when owned by the same guardian', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([{ dep_id: 30, req_id: 13 }]);

    await expect(
      repository.upsertDependent(
        {
          name: 'Menor',
          identityDocument: '1190001001',
          birthdate: '2016-05-14',
          termsAccepted: true,
        },
        13,
        manager as never,
      ),
    ).resolves.toBe(30);
  });

  it('computes authoritative eligibility flags in findDependentsByRequester', async () => {
    const query = vi.fn().mockResolvedValueOnce([
      {
        depId: 1,
        name: 'Samuel Nuevo',
        identityDocument: '1190001001',
        birthdate: '2018-05-14',
        gender: 'M',
        relationshipId: 1,
        relationshipDescription: 'madre',
        assignedAt: '2026-10-01T10:00:00.000Z',
        priorAppointmentsCount: 0,
        hasOpenValuation: false,
        carePackageState: null,
      },
      {
        depId: 2,
        name: 'Valeria Segunda',
        identityDocument: '1190001002',
        birthdate: '2015-05-14',
        gender: 'F',
        relationshipId: 1,
        relationshipDescription: 'madre',
        assignedAt: '2026-10-01T10:00:00.000Z',
        priorAppointmentsCount: 2,
        hasOpenValuation: false,
        carePackageState: null,
      },
      {
        depId: 3,
        name: 'Carlos Adulto',
        identityDocument: '1190001003',
        birthdate: '2000-01-01',
        gender: 'M',
        relationshipId: 1,
        relationshipDescription: 'madre',
        assignedAt: '2026-10-01T10:00:00.000Z',
        priorAppointmentsCount: 0,
        hasOpenValuation: false,
        carePackageState: null,
      },
      {
        depId: 4,
        name: 'Salomé Con Paquete',
        identityDocument: '1190001004',
        birthdate: '2016-01-01',
        gender: 'F',
        relationshipId: 1,
        relationshipDescription: 'madre',
        assignedAt: '2026-10-01T10:00:00.000Z',
        priorAppointmentsCount: 1,
        hasOpenValuation: false,
        carePackageState: 'finalizado',
      },
    ]);
    const repository = new AppointmentsRepository({ query } as never);

    const rows = await repository.findDependentsByRequester(13);

    expect(rows[0].eligibility).toEqual({
      isMinor: true,
      hasPriorAppointments: false,
      hasOpenValuation: false,
      carePackageState: null,
      canRequestValuation: true,
      canSelectFirstSlot: true,
      blockingReason: null,
    });
    expect(rows[1].eligibility).toEqual({
      isMinor: true,
      hasPriorAppointments: true,
      hasOpenValuation: false,
      carePackageState: null,
      canRequestValuation: true,
      canSelectFirstSlot: false,
      blockingReason: null,
    });
    expect(rows[2].eligibility).toMatchObject({
      isMinor: false,
      canRequestValuation: false,
      canSelectFirstSlot: false,
      blockingReason: 'DEPENDENT_MUST_BE_MINOR',
    });
    expect(rows[3].eligibility).toMatchObject({
      carePackageState: 'finalizado',
      canRequestValuation: false,
      blockingReason: 'FOLLOW_UP_VALUATION_REQUIRED_WITH_TREATING_PSYCHOLOGIST',
    });
  });

  it('rejects createDependentForRequester when document matches another guardian or the requester', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([
      { per_id: 13, identity_document: '1075601101' },
    ]);

    await expect(
      repository.createDependentForRequester({
        requesterId: 13,
        name: 'Samuel',
        identityDocument: '1075601101',
        birthdate: '2016-05-14',
        relationshipId: 1,
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({
        error: 'DEPENDENT_SAME_DOCUMENT_AS_REQUESTER',
      }),
    });

    manager.query
      .mockResolvedValueOnce([{ per_id: 13, identity_document: '1075601101' }])
      .mockResolvedValueOnce([{ dep_id: 2, req_id: 15 }]);

    await expect(
      repository.createDependentForRequester({
        requesterId: 13,
        name: 'Valeria',
        identityDocument: '1190001002',
        birthdate: '2014-09-22',
        relationshipId: 1,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        error: 'DEPENDENT_BELONGS_TO_ANOTHER_REQUESTER',
      }),
    });
  });

  it('rejects createRequestForExistingDependent with 404 when dependent does not belong to requester', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([]);

    await expect(
      repository.createRequestForExistingDependent({
        requesterId: 13,
        depId: 99,
        appType: 'virtual',
        appReason: null,
        dependentTermsAccepted: true,
      }),
    ).rejects.toMatchObject({
      status: 404,
      response: expect.objectContaining({ error: 'DEPENDENT_NOT_FOUND' }),
    });
  });

  it('rejects createRequestForExistingDependent when dependent has turned 18', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query.mockResolvedValueOnce([
      {
        dep_id: 3,
        dep_name: 'Carlos Adulto',
        dep_birthdate: '2000-01-01',
        per_id: 13,
        per_name: 'María López',
        per_email: 'maria@example.com',
        per_identity_document: '1075601101',
        per_card_type: 'CC',
        per_contact_number: '3201112201',
        per_birthdate: '1980-03-21',
      },
    ]);

    await expect(
      repository.createRequestForExistingDependent({
        requesterId: 13,
        depId: 3,
        appType: 'virtual',
        appReason: null,
        dependentTermsAccepted: true,
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ error: 'DEPENDENT_MUST_BE_MINOR' }),
    });
  });

  it('creates a pending appointment and records dependent consent for an existing dependent without slot', async () => {
    const { repository, manager } = createTransactionalRepository();
    const policyIds: Record<string, number> = {
      data_treatment: 1,
      dependent_consent: 2,
      privacy_policy: 5,
    };
    manager.query.mockImplementation(async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM requester_dependent rd')) {
        return [{
          dep_id: 1,
          dep_name: 'Samuel López',
          dep_birthdate: '2016-05-14',
          per_id: 13,
          per_name: 'María López',
          per_email: 'maria@example.com',
          per_identity_document: '1075601101',
          per_card_type: 'CC',
          per_contact_number: '3201112201',
          per_birthdate: '1990-03-21',
        }];
      }
      if (sql.includes('INSERT INTO appointments')) return [{ app_id: 77 }];
      if (sql.includes('FROM policy_documents')) {
        return [{ pd_id: policyIds[String(values?.[0])] }];
      }
      return [];
    });

    const created = await repository.createRequestForExistingDependent({
      requesterId: 13,
      depId: 1,
      appType: 'virtual',
      appReason: 'Nueva valoración',
      dependentTermsAccepted: true,
      acceptance: { ipAddress: '198.51.100.5', channel: 'web' },
    });

    expect(created).toEqual({
      appId: 77,
      requesterName: 'María López',
      requesterEmail: 'maria@example.com',
      dependentName: 'Samuel López',
    });
    const policyInserts = manager.query.mock.calls
      .filter(([sql]) => String(sql).includes('INSERT INTO policy_acceptance'))
      .map(([, values]) => values);
    expect(policyInserts).toEqual([
      [13, null, 1, 77, '198.51.100.5', 'web', null],
      [13, null, 5, 77, '198.51.100.5', 'web', null],
      [13, 1, 2, 77, '198.51.100.5', 'web', null],
    ]);
  });

  it('rejects slot selection on createRequestForExistingDependent when dependent already has prior appointments', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([
        {
          dep_id: 1,
          dep_name: 'Samuel López',
          dep_birthdate: '2016-05-14',
          per_id: 13,
          per_name: 'María López',
          per_email: 'maria@example.com',
          per_identity_document: '1075601101',
          per_card_type: 'CC',
          per_contact_number: '3201112201',
          per_birthdate: '1990-03-21',
        },
      ])
      .mockResolvedValueOnce([]) // care_packages check
      .mockResolvedValueOnce([]) // open valuation check
      .mockResolvedValueOnce([{ count: 1 }]); // countPriorAppointments > 0

    await expect(
      repository.createRequestForExistingDependent({
        requesterId: 13,
        depId: 1,
        appType: 'virtual',
        appReason: null,
        dependentTermsAccepted: true,
        slot: { appDate: new Date('2099-05-01T14:00:00.000Z'), duration: 60 },
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ error: 'SECRETARY_ASSIGNMENT_REQUIRED' }),
    });
  });

  it('counts prior appointments for dependents across patient identity independent of requester ID', async () => {
    const query = vi.fn().mockResolvedValueOnce([{ count: 2 }]);
    const repository = new AppointmentsRepository({ query } as never);

    await expect(repository.countPriorAppointments(13, 5)).resolves.toBe(2);
    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toContain('($2::int IS NOT NULL AND app_patient_dependent_id = $2)');
    expect(sql).toContain('($2::int IS NULL AND req_id = $1 AND app_patient_dependent_id IS NULL)');
  });

  it('rejects a midnight-crossing 23:00-00:00 Bogota slot during first-appointment auto-assignment', async () => {
    const { repository, manager } = createTransactionalRepository();
    manager.query
      .mockResolvedValueOnce([{
        per_id: 7,
        identity_document: '10212265698',
        matches_identity_document: true,
        matches_email: true,
        has_user: false,
      }])
      .mockResolvedValueOnce([]) // ensureRequesterRole
      .mockResolvedValueOnce([]) // care_packages check
      .mockResolvedValueOnce([]) // open valuation check
      .mockResolvedValueOnce([{ count: 0 }]); // countPriorAppointments = 0

    await expect(
      repository.createRequest({
        requester: requester(),
        dependent: null,
        appType: 'virtual',
        appReason: null,
        slot: {
          appDate: new Date('2099-05-02T04:00:00.000Z'), // 2099-05-01 23:00 Bogota
          duration: 60,
        },
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ error: 'SCHEDULE_SLOT_TAKEN' }),
    });

    expect(
      manager.query.mock.calls.some(([sql]) =>
        String(sql).includes('INSERT INTO schedule_occupancy'),
      ),
    ).toBe(false);
  });
});
