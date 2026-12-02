"""Internal enrichment endpoints: Passport identity is enforced by Express."""
from fastapi import APIRouter, Depends, Request
from starlette.concurrency import run_in_threadpool
from app.api.dependencies import require_service_auth
from app.api.learning import payload, bounded
from app.schemas.enrichment import ReportRequest, SessionReport, DiscoveryRankRequest, DiscoveryRanking
from app.core.constants import MAX_PDF_PAGES
from app.core.errors import APIError
from app.rag.ingestion.handwriting import prepare_images

router = APIRouter(prefix='/internal/learning', dependencies=[Depends(require_service_auth)])

@router.post('/report')
async def report(request: Request):
    body = await payload(request, ReportRequest)
    async def operation(models):
        stats = {'input_tokens': 0, 'output_tokens': 0}
        packet = {'attempt': body.attempt, 'resources': [r.model_dump(mode='json') for r in body.context.resources[:12]]}
        result = await models.learning(SessionReport, packet=packet, stats=stats, role='coaching',
            task='Summarize only this completed attempt. Tie each strength/focusArea to an exact questionId. Strengths need independently submitted, scored evidence; a revealed or skipped answer is not a strength. Describe partial credit precisely. Separate automatic choice scoring from advisory AI written/code scoring and pending assessments. Do not infer mastery, improvement or trends from one session. Give up to three concrete next steps. A question with pending grading is not proven wrong. Do not invent sources or actions.')
        return {**result.model_dump(mode='json'), 'model': models.settings.coaching_model, 'usage': stats}
    return await bounded(request, operation)

@router.post('/rank-discovery')
async def rank_discovery(request: Request):
    body = await payload(request, DiscoveryRankRequest)
    async def operation(models):
        stats = {'input_tokens': 0, 'output_tokens': 0}
        packet = body.model_dump(mode='json')
        packet['context']['resources'] = packet['context']['resources'][:20]
        packet['context']['attempts'] = packet['context']['attempts'][:6]
        for attempt in packet['context']['attempts']:
            attempt['misses'] = attempt.get('misses', [])[:3]
        result = await models.learning(DiscoveryRanking, packet=packet, stats=stats, role='coaching',
            task='Rank exactly the three supplied source-grounded cards by predicted usefulness and likely interest. Prioritize recentActivity in this context: recently viewed, created or updated courses, books, notes and other materials, along with recent chat and observed quiz mistakes. Do not ask for a subject or invent interests. Use declared interests only as secondary context. The relevance value is a heuristic score, not a measured probability. No history means choose useful starting questions without inventing preferences. Provide one short topic label and an honest specific reason per card. Never claim mastery or use reveals as evidence of understanding. Use cardIndex 0, 1 and 2 exactly once.')
        return {**result.model_dump(mode='json'), 'model': models.settings.coaching_model, 'usage': stats}
    return await bounded(request, operation)

async def file_bytes(request):
    media = request.headers.get('content-type', '').split(';')[0].lower().strip()
    if media not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') or request.headers.get('content-encoding', 'identity') != 'identity':
        raise APIError(415, 'unsupported_media_type', 'Send an unencoded PDF or supported photo.')
    limit = request.app.state.settings.max_pdf_bytes
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise APIError(413, 'file_too_large', 'The file exceeds the upload limit.')
        data.extend(chunk)
    return bytes(data), media, limit

@router.get('/handwriting-policy')
async def handwriting_policy(request: Request):
    return {'maxPages': MAX_PDF_PAGES, 'maxBytes': request.app.state.settings.max_pdf_bytes, 'mediaTypes': ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']}

@router.post('/inspect-handwriting')
async def inspect_handwriting(request: Request):
    data, media, limit = await file_bytes(request)
    packet = await run_in_threadpool(prepare_images, data, media, max_bytes=limit, render=False)
    packet.pop('images')
    return packet

@router.post('/transcribe')
async def transcribe(request: Request):
    data, media, limit = await file_bytes(request)
    async def operation(models):
        packet = await run_in_threadpool(prepare_images, data, media, max_bytes=limit)
        result, stats = await models.transcribe(packet.pop('images'))
        if [p.number for p in result.pages] != list(range(1, packet['page_count'] + 1)):
            raise APIError(503, 'transcription_invalid', 'The transcription did not cover the uploaded pages.')
        if not any(p.text.strip() for p in result.pages):
            raise APIError(422, 'transcription_empty', 'No legible handwriting was found. Try a clearer photo.')
        return {**result.model_dump(mode='json'), **packet, 'model': models.settings.study_model, 'usage': stats}
    return await bounded(request, operation)
