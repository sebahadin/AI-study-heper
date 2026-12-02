import { expect } from 'chai';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../src/app.mjs';
import { User, Note, StudyArtifact, ChatQuota } from '../../src/db.mjs';
import { QuizAttempt, QuizDefinition } from '../../src/learning/models.mjs';
import { LearningRepository } from '../../src/learning/repository.mjs';
import { LearningService } from '../../src/learning/service.mjs';
import { DiscoverySession } from '../../src/learning/enrichment.mjs';
import { StudyActivity } from '../../src/learning/activity.mjs';
import { createIndexingJob } from '../../src/documents/indexing-policy.mjs';
import { StudyScopeResolver } from '../../src/retrieval/scope.mjs';
import { StudySearchService } from '../../src/retrieval/service.mjs';
import { ResourceGrader } from '../../src/learning/grader.mjs';

const integration = process.env.TEST_DSN ? describe : describe.skip;
const selection = { library: true, notes: [], books: [], documents: [], courses: [] };
const question = { id: 'q1', kind: 'written', prompt: 'What input does binary search need?', options: [], correctIndex: null,
  referenceAnswer: 'The input must be sorted so the comparison can rule out half of the remaining interval.',
  rubric: [{ description: 'Explain sorted order and why it permits eliminating a half.', maxPoints: 2 }],
  explanation: 'Order is the key requirement.', citationNumbers: [1], language: '', starterCode: '' };
function result(points = 2) {
  return { outcome: 'graded', confidence: 'high', confidenceReason: 'The saved answer and cited paragraph clearly establish the criterion.',
    criteria: [{ index: 0, points, reason: points ? 'The answer explains the sorted-order requirement.' : 'The response incorrectly says random order works.', citationNumbers: [1] }],
    feedback: points ? 'Correct. You explain why ordering eliminates a half.' : 'Needs work. Sort the input before using binary search.', model: 'test-grader' };
}

describe('Bounded grading validation', () => {
  const grader = new ResourceGrader({});
  it('can be confident against a clear creator-provided reference, without pretending to have passage citations', () => {
    const value = result(); value.criteria[0].citationNumbers = []; value.confidenceReason = 'The creator’s expected answer and rubric clearly establish the result.';
    const assessed = grader.validate(value, question, { basis: 'reference', evidence: [], citations: [] });
    expect(assessed.confidence).to.equal('high'); expect(assessed.basis).to.equal('reference'); expect(assessed.earned).to.equal(2);
  });
  it('rejects invented citations, over-awarded points, and scored abstentions', () => {
    const grounding = { basis: 'sources', evidence: [{ number: 1 }], citations: [] };
    for (const change of [v => { v.criteria[0].citationNumbers = [12]; }, v => { v.criteria[0].points = 3; }, v => { v.outcome = 'insufficient_evidence'; v.confidence = 'low'; }]) {
      const value = result(); change(value); expect(() => grader.validate(value, question, grounding)).to.throw();
    }
  });
});

integration('Resource-grounded grading and suggested-card answers', () => {
  let user, other, note, citation, passage, learning, alice, bob, calls, ai, now;
  before(async () => {
    if (!process.env.TEST_DSN.endsWith('_test')) {throw new Error('Use a disposable test database.');}
    await mongoose.connect(process.env.TEST_DSN);
    await Promise.all([QuizAttempt, QuizDefinition, DiscoverySession].map(m => m.createIndexes()));
  });
  after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(async () => {
    await Promise.all([User, Note, StudyArtifact, ChatQuota, QuizAttempt, QuizDefinition, DiscoverySession, StudyActivity].map(m => m.deleteMany({})));
    now = new Date(); calls = [];
    const password = await bcrypt.hash('synthetic-test-password', 4);
    [user, other] = await User.create([{ username: 'grader-alice', email: 'grade-alice@example.test', password }, { username: 'grader-bob', email: 'grade-bob@example.test', password }]);
    note = await Note.create({ user: user._id, title: 'Search ordering', content: 'Binary search requires sorted input. The middle comparison eliminates half of the remaining interval.' });
    const source = { source_type: 'note', source_id: String(note._id), source_version: note.sourceVersion, index_generation: randomUUID() };
    citation = { number: 1, chunk_id: 'note-'+'a'.repeat(64), source, locator: 'paragraph 1', title: note.title, href: '/notes/'+note._id };
    passage = { citation: { chunk_id: citation.chunk_id, source, locator: citation.locator }, text: note.content };
    await Note.updateOne({ _id: note._id }, { indexing: { ...createIndexingJob(user._id, note.sourceVersion, now), status: 'ready', activeGeneration: source.index_generation,
      embeddingModel: 'test-model', indexVersion: 'test-index', passages: [passage] } });
    const resolver = new StudyScopeResolver({ profile: async () => ({ embedding_model: 'test-model', index_version: 'test-index' }) });
    const search = new StudySearchService({ resolver, client: {} });
    ai = { async call(action, body) { calls.push({ action, body }); return result(); } };
    learning = new LearningService({ repository: new LearningRepository({ clock: () => now }), client: ai,
      chat: { search, repository: { async quota() {} }, dailyTurns: 50, globalTurns: 200 } });
    const app = createApp({ learningService: learning, studySearchService: search });
    alice = request.agent(app); bob = request.agent(app);
    await alice.post('/api/auth/login').send({ username: user.username, password: 'synthetic-test-password' }).expect(200);
    await bob.post('/api/auth/login').send({ username: other.username, password: 'synthetic-test-password' }).expect(200);
  });
  async function submitted(q = question) {
    const definition = await learning.repository.define(user._id, { key: randomUUID(), title: 'Search practice', origin: 'generated', questions: [q], selection, citations: [citation], associations: {} });
    const attempt = await learning.repository.start(user._id, definition, randomUUID());
    return learning.submit(user._id, String(attempt._id), 'q1', { revision: attempt.revision, answer: 'The array is sorted, letting a comparison discard half.', reveal: false });
  }
  const assess = id => alice.post(`/api/learning/attempts/${id}/assessments/q1`).send({});
  async function cards() {
    const draft = { kind: 'flashcards', title: 'Search ideas', cards: [0,1,2].map(i => ({ front: `What is ordering idea ${i+1}?`, back: question.referenceAnswer, explanation: 'From the saved ordering note.', citationNumbers: [1] })), citations: [citation] };
    const artifact = await StudyArtifact.create({ user: user._id, requestId: randomUUID(), kind: 'flashcards', status: 'draft', request: { selection }, draft });
    return DiscoverySession.create({ user: user._id, requestId: randomUUID(), selection, status: 'ready', artifactId: artifact._id,
      cards: [0,1,2].map(cardIndex => ({ cardIndex, topic: 'Search', reason: 'Your recent note.', relevance: 90-cardIndex })), openedAt: now });
  }
  it('grades with current canonical passages, exposes specific confidence and citations, and reuses a completed assessment', async () => {
    const attempt = await submitted();
    const response = (await assess(attempt._id).expect(200)).body.attempt;
    expect(calls[0].body.evidence[0].text).to.equal(note.content); expect(calls[0].body.question.referenceAnswer).to.equal(question.referenceAnswer);
    expect(response.assessments.q1).to.include({ outcome: 'graded', confidence: 'high', verdict: 'Correct', earned: 2, basis: 'sources' });
    expect(response.assessments.q1.criteria[0].citationNumbers).to.deep.equal([1]);
    expect(response.assessments.q1.citations[0].href).to.equal('/notes/'+note._id);
    await assess(attempt._id).expect(200); expect(calls).to.have.length(1);
    expect(JSON.stringify(response)).not.to.match(/leaseId|leaseUntil/);
  });
  it('requires the question creator to supply an expected answer before making a grading call', async () => {
    const attempt = await submitted({ ...question, referenceAnswer: '' });
    const response = (await assess(attempt._id).expect(200)).body.attempt;
    expect(response.assessments.q1.outcome).to.equal('insufficient_evidence');
    expect(response.assessments.q1.confidenceReason).to.include('expected answer'); expect(calls).to.have.length(0);
  });
  it('keeps suggested questions and their creator reference fixed once an answer has been submitted', async () => {
    const session = await cards(), base = `/api/learning/discovery/${session._id}`;
    await alice.post(base+'/answers').send({ position: 0, answer: 'Sorted input eliminates half.' }).expect(200);
    await StudyArtifact.updateOne({ _id: session.artifactId }, { $set: { 'draft.cards.0.back': 'A changed reference.', 'draft.cards.1.front': 'A changed question.' } });
    const displayed = (await alice.get('/api/learning/discovery').expect(200)).body.session;
    expect(displayed.cards[0].back).to.equal(question.referenceAnswer); expect(displayed.cards[1].front).to.equal('What is ordering idea 2?');
    await alice.post(base+'/assess').send({ position: 0 }).expect(200);
    expect(calls[0].body.question.referenceAnswer).to.equal(question.referenceAnswer);
  });
  it('can confidently grade a wrong response as zero when the reference supports that judgment', async () => {
    const attempt = await submitted(); ai.call = async () => result(0);
    const response = (await assess(attempt._id).expect(200)).body.attempt;
    expect(response.assessments.q1).to.include({ confidence: 'high', verdict: 'Needs work', earned: 0 });
  });
  it('leaves unavailable sources ungraded without a paid call or an unsupported zero, then permits retry', async () => {
    const attempt = await submitted();
    await Note.updateOne({ _id: note._id }, { 'indexing.status': 'queued' });
    let response = (await assess(attempt._id).expect(200)).body.attempt;
    expect(response.assessments.q1).to.include({ outcome: 'insufficient_evidence', earned: null, confidence: 'low' });
    expect(response.summary.ai).to.include({ graded: 0, pending: 1 }); expect(response.summary.misses).to.have.length(0); expect(calls).to.have.length(0);
    await Note.updateOne({ _id: note._id }, { 'indexing.status': 'ready' });
    response = (await assess(attempt._id).expect(200)).body.attempt;
    expect(response.assessments.q1.earned).to.equal(2); expect(calls).to.have.length(1);
  });
  it('discards a confident model result if the source changes while grading', async () => {
    const attempt = await submitted();
    ai.call = async () => { await Note.updateOne({ _id: note._id }, { sourceVersion: randomUUID() }); return result(); };
    const response = (await assess(attempt._id).expect(200)).body.attempt;
    expect(response.assessments.q1.outcome).to.equal('insufficient_evidence'); expect(response.assessments.q1.earned).to.equal(null);
    expect(response.assessments.q1.confidenceReason).to.include('changed while');
  });
  it('blocks owner changes and invented evidence references without losing submitted answers', async () => {
    const attempt = await submitted(); await Note.updateOne({ _id: note._id }, { user: other._id });
    const response = (await assess(attempt._id).expect(200)).body.attempt;
    expect(response.assessments.q1.outcome).to.equal('insufficient_evidence'); expect(calls).to.have.length(0);
    await Note.updateOne({ _id: note._id }, { user: user._id });
    ai.call = async () => { const value = result(); value.criteria[0].citationNumbers = [12]; return value; };
    await assess(attempt._id).expect(503); expect((await learning.repository.owned(user._id, String(attempt._id))).answers.q1.submitted).to.equal(true);
    await bob.post(`/api/learning/attempts/${attempt._id}/assessments/q1`).send({}).expect(404);
  });
  it('accepts a valid structured abstention without recording it as failed learning', async () => {
    const attempt = await submitted();
    ai.call = async () => ({ outcome: 'insufficient_evidence', confidence: 'low', confidenceReason: 'The supplied answer and source disagree.',
      criteria: [{ index: 0, points: null, reason: 'The reference requires clarification.', citationNumbers: [1] }], feedback: 'Not graded. Clarify the reference before scoring.' });
    const response = (await assess(attempt._id).expect(200)).body.attempt;
    expect(response.assessments.q1.earned).to.equal(null); expect(response.summary.ai.pending).to.equal(1); expect(response.summary.ai.graded).to.equal(0);
  });
  it('saves optional flashcard responses before grading, prevents duplicate grading and records the finished practice session', async () => {
    const session = await cards(), base = `/api/learning/discovery/${session._id}`;
    let response = (await alice.post(base+'/answers').send({ position: 0, answer: 'Sorted input permits eliminating half.' }).expect(200)).body.session;
    expect(response.cards[0].answer.value).to.include('Sorted'); expect(response.cards[0].revealed).to.equal(true);
    expect(response.cards[1]).not.to.have.property('back'); expect(response.cards[1]).not.to.have.property('answer');
    response = (await alice.post(base+'/assess').send({ position: 0 }).expect(200)).body.session;
    expect(response.cards[0].answer.assessment.confidence).to.equal('high');
    await alice.post(base+'/assess').send({ position: 0 }).expect(200); expect(calls).to.have.length(1);
    await alice.post(base+'/answers').send({ position: 0, answer: 'Changed after reading the answer.' }).expect(409);
    await alice.post(base+'/interact').send({ position: 0, action: 'next' }).expect(200);
    for (const position of [1,2]) {
      await alice.post(base+'/interact').send({ position, action: 'reveal' }).expect(200);
      await alice.post(base+'/answers').send({ position, answer: 'Copied after revealing.' }).expect(400);
      await alice.post(base+'/interact').send({ position, action: 'next' }).expect(200);
    }
    const attempt = await learning.repository.owned(user._id, response.attemptId);
    expect(attempt.status).to.equal('completed'); expect(Object.keys(attempt.answers)).to.have.length(1);
    expect(await QuizAttempt.countDocuments()).to.equal(1);
  });
  it('keeps flashcard answers available after an AI outage and rejects forged identities, scores and other owners', async () => {
    const session = await cards(), base = `/api/learning/discovery/${session._id}`;
    await bob.post(base+'/answers').send({ position: 0, answer: 'Private?' }).expect(404);
    await alice.post(base+'/answers').send({ position: 0, answer: 'Sorted input.', score: 2 }).expect(400);
    await alice.post(base+'/answers').send({ position: 0, answer: 'Sorted input.' }).expect(200);
    ai.call = async () => { throw new Error('PRIVATE_PROVIDER_ERROR'); };
    const failure = await alice.post(base+'/assess').send({ position: 0 }).expect(503); expect(failure.text).not.to.include('PRIVATE_PROVIDER_ERROR');
    const response = (await alice.get('/api/learning/discovery').expect(200)).body.session;
    expect(response.cards[0].answer.value).to.equal('Sorted input.'); expect(response.cards[0].answer.assessment.status).to.equal('failed');
  });
});
