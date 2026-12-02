import { randomUUID } from 'node:crypto';
import { ChatError, citationKey } from '../chat/policy.mjs';
import { sourceKey } from '../retrieval/scope.mjs';

export const ASSESSMENT_EVIDENCE_CHARACTERS = 12000;
const invalid = () => { throw new ChatError(503, 'assessment_invalid', 'The AI assessment could not be verified. Your answer is saved.'); };
const text = (value, max) => typeof value === 'string' && !!value.trim() && value.length <= max;
const unavailable = (reason) => ({ basis: 'unavailable', evidence: [], citations: [], reason });

export class ResourceGrader {
  constructor({ search, client }) { Object.assign(this, { search, client }); }
  async evidence(user, row, question) {
    if (!text(question.referenceAnswer, 4000)) { return unavailable('The question creator needs to provide an expected answer before it can be graded.'); }
    const numbers = [...new Set(question.citationNumbers || [])];
    if (!numbers.length) {return { basis: 'reference', evidence: [], citations: [] };}
    const raw = numbers.map(number => row.citations?.find(c => c.number === number));
    if (raw.some(c => !c?.source) || raw.length > 12) {return unavailable('The saved question has incomplete source references.');}
    try {
      const resolved = await this.search.resolver.resolve(user, row.selection);
      const allowed = new Set(resolved.sources.map(sourceKey));
      if (raw.some(c => !allowed.has(sourceKey(c.source)))) {return unavailable('The original source changed, was removed, or is not currently searchable.');}
      const sources = [...new Map(raw.map(c => [sourceKey(c.source), c.source])).values()];
      const result = await this.search.passages.fetch({
        context: { user_id: String(user), run_id: randomUUID(), scope: { scope_id: String(row._id), selection: row.selection, sources } },
        chunk_ids: [...new Set(raw.map(c => c.chunk_id))],
      });
      const passages = new Map(result.passages.map(p => [citationKey(p.citation), p]));
      const descriptors = new Map(resolved.descriptors.map(d => [sourceKey(d), d]));
      let size = 0;
      const evidence = [], citations = [];
      for (const citation of raw) {
        const passage = passages.get(citationKey(citation));
        if (!passage?.text?.trim()) {return unavailable('A cited passage is no longer available for checking this answer.');}
        if (size + passage.text.length > ASSESSMENT_EVIDENCE_CHARACTERS) {return unavailable('The cited material exceeds the grading evidence limit. Use a more focused question.');}
        size += passage.text.length;
        const descriptor = descriptors.get(sourceKey(citation.source));
        if (!descriptor) {return unavailable('A source could not be authorized for grading.');}
        const title = descriptor.title.slice(0, 200), locator = passage.citation.locator.slice(0, 300);
        evidence.push({ number: citation.number, title, locator, text: passage.text });
        citations.push({ ...passage.citation, number: citation.number, title, href: descriptor.href });
      }
      return { basis: 'sources', evidence, citations };
    } catch (error) {
      if ([404, 409, 422].includes(error.status)) {return unavailable('The original study material changed or is no longer accessible.');}
      throw error;
    }
  }
  abstain(question, reason) {
    return { outcome: 'insufficient_evidence', confidence: 'low', confidenceReason: reason,
      basis: 'unavailable', earned: null, verdict: 'Not graded', citations: [],
      criteria: question.rubric.map(c => ({ ...c, points: null, reason: 'No score assigned without enough supporting material.', citationNumbers: [] })),
      feedback: `${reason} Your answer is saved. Restore or re-index the source, or review this question before requesting grading again.` };
  }
  validate(result, question, grounding) {
    if (!result || !['graded', 'insufficient_evidence'].includes(result.outcome) || !['high', 'medium', 'low'].includes(result.confidence)
      || !text(result.confidenceReason, 600) || !text(result.feedback, 3000)
      || !Array.isArray(result.criteria) || result.criteria.length !== question.rubric.length) {invalid();}
    const allowed = new Set(grounding.evidence.map(e => e.number));
    const graded = result.outcome === 'graded';
    if (graded && result.confidence === 'low' || !graded && result.confidence !== 'low') {invalid();}
    const criteria = result.criteria.map((entry, i) => {
      if (entry.index !== i || !text(entry.reason, 600) || !Array.isArray(entry.citationNumbers) || entry.citationNumbers.length > 12
        || new Set(entry.citationNumbers).size !== entry.citationNumbers.length || entry.citationNumbers.some(n => !Number.isInteger(n) || !allowed.has(n))
        || (graded ? !Number.isInteger(entry.points) || entry.points < 0 || entry.points > question.rubric[i].maxPoints : entry.points !== null)) {invalid();}
      return { ...question.rubric[i], points: entry.points, reason: entry.reason, citationNumbers: entry.citationNumbers };
    });
    let confidence = result.confidence, confidenceReason = result.confidenceReason;
    if (graded && confidence === 'high' && grounding.basis === 'sources' && criteria.some(c => !c.citationNumbers.length)) {
      confidence = 'medium';
      confidenceReason = 'The saved reference supports this assessment, but direct passage support does not cover every criterion.';
    }
    const earned = graded ? criteria.reduce((sum, c) => sum + c.points, 0) : null;
    const max = question.rubric.reduce((sum, c) => sum + c.maxPoints, 0);
    return { outcome: result.outcome, confidence, confidenceReason, basis: grounding.basis, earned,
      verdict: !graded ? 'Not graded' : earned === max ? 'Correct' : earned === 0 ? 'Needs work' : 'Partly correct',
      feedback: result.feedback, criteria, citations: grounding.citations };
  }
  async assess(user, row, question, answer, reserve) {
    const grounding = await this.evidence(user, row, question);
    if (grounding.basis === 'unavailable') {return this.abstain(question, grounding.reason);}
    await reserve();
    const result = await this.client.call('assess', {
      question: { kind: question.kind, prompt: question.prompt, referenceAnswer: question.referenceAnswer, rubric: question.rubric, language: question.language || '' },
      answer, basis: grounding.basis, evidence: grounding.evidence,
    });
    const assessment = this.validate(result, question, grounding);
    // A document edit/deletion during generation must never leave a confident, stale grade.
    const current = await this.evidence(user, row, question);
    if (JSON.stringify(current.evidence) !== JSON.stringify(grounding.evidence) || current.basis !== grounding.basis)
      {return this.abstain(question, 'The source material changed while the answer was being graded.');}
    return { ...assessment, model: String(result.model || '').slice(0, 100) };
  }
}
