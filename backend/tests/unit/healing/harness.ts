import type { SafetyPolicy } from '@phoenix/shared';
import { ActionExecutor } from '../../../src/actions/actionExecutor';
import { ActionRegistry, type ActionOverrides } from '../../../src/actions/actionRegistry';
import { ApprovalService } from '../../../src/actions/approvalService';
import type { HealthSample } from '../../../src/actions/ports';
import { DEFAULT_SAFETY_POLICY } from '../../../src/actions/safetyPolicy';
import { IncidentResponseEngine } from '../../../src/engines/incidentResponseEngine';
import { SelfHealingEngine } from '../../../src/engines/selfHealingEngine';
import { VerificationEngine } from '../../../src/engines/verificationEngine';
import {
  FakeClock,
  FakeControl,
  InMemoryApprovalRepo,
  InMemoryExecutionRepo,
  InMemoryIncidentRepo,
  InMemoryLockRepo,
  RecordingBus,
  RecordingTimeline,
  ScriptedProbe,
  fakeSleep,
  HEALTHY,
} from './fakes';

export function buildHarness(
  opts: {
    overrides?: ActionOverrides;
    policy?: SafetyPolicy;
    probe?: (HealthSample | Error)[];
  } = {},
) {
  const clock = new FakeClock();
  const sleep = fakeSleep(clock);
  const registry = new ActionRegistry(opts.overrides);
  const control = new FakeControl();
  const locks = new InMemoryLockRepo();
  const executions = new InMemoryExecutionRepo();
  const approvalsRepo = new InMemoryApprovalRepo();
  const incidents = new InMemoryIncidentRepo();
  const timeline = new RecordingTimeline();
  const events = new RecordingBus();
  const probe = new ScriptedProbe(opts.probe ?? [HEALTHY]);
  const policy = { ...DEFAULT_SAFETY_POLICY, ...opts.policy };

  const incidentEngine = new IncidentResponseEngine({ incidents, timeline, events, clock });
  const executor = new ActionExecutor({
    registry,
    control,
    locks,
    executions,
    incidents,
    timeline,
    events,
    clock,
    sleep,
    random: () => 0.5,
    ownerId: 'test-node-1',
  });
  const approvals = new ApprovalService({ approvals: approvalsRepo, registry, timeline, events, clock });
  const verification = new VerificationEngine({
    probe,
    executions,
    incidentEngine,
    timeline,
    events,
    clock,
    sleep,
    mode: 'demo',
  });
  const healing = new SelfHealingEngine({
    registry,
    executor,
    approvals,
    incidentEngine,
    verification,
    executions,
    control,
    timeline,
    events,
    clock,
    policy: () => policy,
  });
  return {
    clock,
    registry,
    control,
    locks,
    executions,
    approvalsRepo,
    incidents,
    timeline,
    events,
    probe,
    incidentEngine,
    executor,
    approvals,
    verification,
    healing,
  };
}
