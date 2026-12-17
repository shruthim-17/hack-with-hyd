import { describe, expect, it } from 'vitest';
import {
  ACTION_IDS,
  INCIDENT_STATUSES,
  isAllowedTransition,
  hasPermission,
  makeInvestigationOutputSchema,
  roleAtLeast,
} from '../src';

describe('incident state machine contract', () => {
  it('rejects DETECTED → RESOLVED', () => {
    expect(isAllowedTransition('DETECTED', 'RESOLVED')).toBe(false);
  });
  it('RESOLVED is reachable only from MONITORING', () => {
    const from = INCIDENT_STATUSES.filter((s) => isAllowedTransition(s, 'RESOLVED'));
    expect(from).toEqual(['MONITORING']);
  });
  it('CLOSED is terminal', () => {
    expect(INCIDENT_STATUSES.some((s) => isAllowedTransition('CLOSED', s))).toBe(false);
  });
});

describe('permissions', () => {
  it('viewer cannot decide approvals; devops can', () => {
    expect(hasPermission('VIEWER', 'approvals:decide')).toBe(false);
    expect(hasPermission('DEVOPS', 'approvals:decide')).toBe(true);
    expect(hasPermission('DEVOPS', 'secrets:manage')).toBe(false);
  });
  it('role ranking', () => {
    expect(roleAtLeast('ADMIN', 'DEVOPS')).toBe(true);
    expect(roleAtLeast('VIEWER', 'DEVOPS')).toBe(false);
  });
});

describe('investigation output schema', () => {
  const base = {
    problem: 'DB timeout',
    affectedService: 'checkout-api',
    rootCause: 'Bad deploy',
    category: 'DATABASE',
    severity: 'P0',
    confidence: 0.9,
    facts: [{ text: 'timeouts after deploy', evidenceRefs: ['log:abc123'] }],
    hypotheses: [],
    impact: 'checkout down',
    recommendedActionId: 'ROLLBACK_DEPLOYMENT',
    alternativeActionIds: [],
    requiresApproval: true,
    memoryInfluence: null,
    summary: '...',
    source: 'fallback',
  };
  it('accepts a permitted action', () => {
    expect(makeInvestigationOutputSchema(ACTION_IDS).safeParse(base).success).toBe(true);
  });
  it('rejects an action outside the server-supplied enum', () => {
    const schema = makeInvestigationOutputSchema(['RESTART_SERVICE']);
    expect(schema.safeParse(base).success).toBe(false);
  });
  it('rejects unknown keys (strict)', () => {
    expect(makeInvestigationOutputSchema().safeParse({ ...base, shell: 'rm -rf /' }).success).toBe(
      false,
    );
  });
});

import { hindsightBankId, hindsightRetainMetadataSchema, investigateRequestSchema } from '../src';

describe('hindsight contracts', () => {
  it('bank id per application', () => {
    expect(hindsightBankId('66f1a2b3c4d5e6f708192a3b')).toBe(
      'phoenix-app-66f1a2b3c4d5e6f708192a3b',
    );
  });
  it('memory mode defaults to ON', () => {
    expect(investigateRequestSchema.parse({}).memoryMode).toBe('ON');
  });
  it('retain metadata requires an outcome label', () => {
    const r = hindsightRetainMetadataSchema.safeParse({ incidentId: 'x', source: 'phoenix' });
    expect(r.success).toBe(false);
  });
});
