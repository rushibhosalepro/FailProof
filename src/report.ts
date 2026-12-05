import type { Verdict } from './types.js';

export function toMarkdown(verdicts: Verdict[]): string {
  const lines = ['# FailProof demo report', ''];
  for (const v of verdicts) {
    lines.push(`## ${v.runId}`);
    lines.push(`- Kind: **${v.classification.kind}** (${v.classification.confidence}) — ${v.classification.reasons.join('; ')}`);
    lines.push(`- Action: **${v.decision.action}** — confidence ${v.decision.confidence} (${v.decision.label})`);
    for (const d of v.decision.dimensions) lines.push(`  - ${d.name}: ${d.score} — ${d.note}`);
    lines.push(`- Proposal: ${v.decision.proposal.summary}`);
    lines.push(`- Guard: **${v.guard.decision}** — ${v.guard.reasons.join('; ')}`);
    if (v.guard.safeScope) lines.push(`  - Safe scope: ${v.guard.safeScope}`);
    lines.push(
      `- Verify: ${v.verification.passed ? 'PASS' : 'PENDING'}${v.verification.simulated ? ' (simulated)' : ''} — ${v.verification.evidence.join('; ')}`,
    );
    const live = Object.entries(v.stages)
      .filter(([, m]) => m.source === 'sie-live')
      .map(([s]) => s);
    lines.push(`- SIE live stages: ${live.length > 0 ? live.join(', ') : 'none (mock)'}`);
    lines.push('');
  }
  return lines.join('\n');
}
