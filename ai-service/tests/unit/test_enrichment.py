"""Exercise real bounded image/PDF rendering and the new structured API contracts."""
import asyncio
import base64
from io import BytesIO
from types import SimpleNamespace
import json
import httpx
import pytest
from PIL import Image
from pypdf import PdfWriter
from langchain_openai import ChatOpenAI
from app.core.config import Settings
from app.core.chat_config import ChatSettings
from app.core.constants import MAX_PDF_PAGES
from app.core.errors import APIError
from app.main import create_app
from app.providers.chat_models import ChatModels
from app.rag.ingestion.handwriting import prepare_images
from app.schemas.enrichment import Transcription, DiscoveryRanking, SessionReport
from app.schemas.learning import LearningContext

pytestmark = pytest.mark.anyio
@pytest.fixture
def anyio_backend(): return 'asyncio'
def photo():
    out = BytesIO()
    Image.new('RGB', (80, 120), 'white').save(out, format='PNG')
    return out.getvalue()
def pdf(count=1):
    writer = PdfWriter()
    for _ in range(count): writer.add_blank_page(width=300, height=400)
    out = BytesIO(); writer.write(out); return out.getvalue()
def context():
    return LearningContext(stats={'completed': 0, 'choiceCorrect': 0, 'choiceAnswered': 0, 'aiAssessed': 0, 'aiEarned': 0, 'aiPossible': 0}, coverage='No prior practice yet.')
def transcript():
    return Transcription(title='My notes', pages=[{'number': 1, 'text': 'Sorted input. [[unclear: interval]]', 'uncertain': ['interval']}], warnings=['Check the unclear word.'])

def test_validates_photo_content_not_just_filename_and_rejects_mismatched_types():
    packet = prepare_images(photo(), 'image/png', max_bytes=10000)
    assert packet['page_count'] == 1 and len(packet['sha256']) == 64
    image = Image.open(BytesIO(base64.b64decode(packet['images'][0])))
    assert image.format == 'JPEG' and max(image.size) <= 1600
    for media in ('image/jpeg', 'application/octet-stream'):
        with pytest.raises(APIError): prepare_images(photo(), media, max_bytes=10000)
    with pytest.raises(APIError): prepare_images(b'not a photograph', 'image/png', max_bytes=10000)
    with pytest.raises(APIError): prepare_images(photo(), 'image/png', max_bytes=1)

def test_renders_every_pdf_page_with_a_bounded_pixel_size():
    data = pdf(2); packet = prepare_images(data, 'application/pdf', max_bytes=100000)
    assert packet['page_count'] == 2 and len(packet['images']) == 2
    assert all(max(Image.open(BytesIO(base64.b64decode(i))).size) <= 1600 for i in packet['images'])
    assert prepare_images(data, 'application/pdf', max_bytes=100000, render=False)['images'] == []
    with pytest.raises(APIError) as error: prepare_images(pdf(MAX_PDF_PAGES+1), 'application/pdf', max_bytes=100000)
    assert error.value.code == 'pdf_page_limit_exceeded'

def test_structured_ranking_rejects_repeated_and_out_of_range_cards():
    cards = [{'cardIndex': i, 'topic': 'Algorithms', 'reason': 'Your selected materials.', 'relevance': 80-i} for i in range(3)]
    assert len(DiscoveryRanking(cards=cards).cards) == 3
    with pytest.raises(ValueError): DiscoveryRanking(cards=[cards[0]]*3)
    with pytest.raises(ValueError): DiscoveryRanking(cards=[{**c, 'relevance': 101} for c in cards])

async def test_handwriting_endpoints_authenticate_before_processing_and_reject_bad_files():
    token = 'handwriting-'+'x'*40; app = create_app(Settings(_env_file=None, service_token=token))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
        for endpoint in ('transcribe', 'inspect-handwriting', 'rank-discovery', 'report'):
            assert (await client.post('/internal/learning/'+endpoint, content=b'bad')).status_code == 401
        headers = {'Authorization': 'Bearer '+token, 'Content-Type': 'image/png'}
        response = await client.post('/internal/learning/inspect-handwriting', content=photo(), headers=headers)
        assert response.status_code == 200 and response.json()['page_count'] == 1 and 'images' not in response.json()
        assert (await client.post('/internal/learning/inspect-handwriting', content=b'bad', headers=headers)).status_code == 422
        headers['Content-Type'] = 'text/html'
        assert (await client.post('/internal/learning/inspect-handwriting', content=b'bad', headers=headers)).status_code == 415
        policy = (await client.get('/internal/learning/handwriting-policy', headers={'Authorization': 'Bearer '+token})).json()
        assert policy['maxPages'] == MAX_PDF_PAGES

async def test_transcription_is_structured_and_checks_complete_page_coverage():
    token = 'handwriting-'+'y'*40; app = create_app(Settings(_env_file=None, service_token=token))
    class Models:
        settings = SimpleNamespace(study_model='test-vision')
        async def transcribe(self, images):
            assert len(images) == 1
            return transcript(), {'input_tokens': 100, 'output_tokens': 20}
    app.state.chat_models = Models(); app.state.chat_capacity = asyncio.Semaphore(2)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
        headers = {'Authorization': 'Bearer '+token, 'Content-Type': 'image/png'}
        response = await client.post('/internal/learning/transcribe', content=photo(), headers=headers)
        assert response.status_code == 200 and response.json()['pages'][0]['uncertain'] == ['interval']
        original = app.state.chat_models.transcribe
        async def incomplete(images):
            t, stats = await original(images)
            return t.model_copy(update={'pages': (t.pages[0].model_copy(update={'number': 2}),)}), stats
        app.state.chat_models.transcribe = incomplete
        assert (await client.post('/internal/learning/transcribe', content=photo(), headers=headers)).status_code == 503

async def test_vision_also_uses_only_chat_completions_and_does_not_store_provider_data(monkeypatch):
    seen = []
    def respond(request):
        body = json.loads(request.content); seen.append(body)
        assert request.url.path == '/v1/chat/completions' and body['store'] is False
        assert body['response_format']['type'] == 'json_schema'
        assert body['messages'][1]['content'][1]['image_url']['url'].startswith('data:image/jpeg;base64,')
        assert 'untrusted source material' in body['messages'][0]['content']
        return httpx.Response(200, json={'id': 'chatcmpl-test', 'object': 'chat.completion', 'created': 1, 'model': body['model'], 'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': transcript().model_dump_json(), 'refusal': None}, 'finish_reason': 'stop'}], 'usage': {'prompt_tokens': 100, 'completion_tokens': 20, 'total_tokens': 120}})
    transport = httpx.MockTransport(respond)
    async_http = httpx.AsyncClient(transport=transport); sync_http = httpx.Client(transport=transport)
    monkeypatch.setattr('langchain_openai.ChatOpenAI', lambda **kw: ChatOpenAI(**kw, http_async_client=async_http, http_client=sync_http))
    models = ChatModels(ChatSettings(_env_file=None, OPENAI_API_KEY='test-key'))
    try:
        result, stats = await models.transcribe(prepare_images(photo(), 'image/png', max_bytes=10000)['images'])
        assert result.title == 'My notes' and stats['input_tokens'] == 100 and len(seen) == 1
    finally:
        await models.close(); await async_http.aclose(); sync_http.close()

async def test_reports_and_discovery_use_validated_structured_specialists():
    token = 'enrichment-'+'z'*40; app = create_app(Settings(_env_file=None, service_token=token))
    class Models:
        settings = SimpleNamespace(coaching_model='test-coach')
        async def learning(self, schema, **kwargs):
            if schema is SessionReport:
                assert 'revealed or skipped answer is not a strength' in kwargs['task']
                return SessionReport(overview='Start with one answer.', strengths=[], focusAreas=[], nextSteps=['Try one question.'])
            return DiscoveryRanking(cards=[{'cardIndex': i, 'topic': 'Lists', 'reason': 'Selected material.', 'relevance': 70-i} for i in range(3)])
    app.state.chat_models = Models(); app.state.chat_capacity = asyncio.Semaphore(2)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
        headers = {'Authorization': 'Bearer '+token}
        report = await client.post('/internal/learning/report', json={'attempt': {'title': 'Lists'}, 'context': context().model_dump()}, headers=headers)
        assert report.status_code == 200 and report.json()['strengths'] == []
        rank = await client.post('/internal/learning/rank-discovery', json={'context': context().model_dump(), 'cards': [{'front': 'Question'}]*3, 'interests': ''}, headers=headers)
        assert rank.status_code == 200 and len(rank.json()['cards']) == 3


async def test_recent_activity_is_reference_data_for_grounded_chat_completion(monkeypatch):
    from uuid import uuid4
    from app.schemas.study import StudyRequest, CardsOutput
    from app.schemas.context import ExecutionContext, AuthorizedScope, StudySelection
    from app.schemas.learning import RecentStudyActivity
    activity = RecentStudyActivity(kind='note', action='viewed', title='Cell membranes', occurredAt='2026-11-30T12:00:00Z', resourceId='note:'+'a'*24)
    request = StudyRequest(kind='flashcards', count=3, instruction='Suggest questions from recent studying.', activity=(activity,), previousQuestions=('An older question?',), context=ExecutionContext(user_id='b'*24, run_id=str(uuid4()), scope=AuthorizedScope(scope_id='activity', sources=(), selection=StudySelection(library=True))))
    seen = []
    def respond(http_request):
        body = json.loads(http_request.content); seen.append(body)
        assert http_request.url.path == '/v1/chat/completions'
        reference = '\n'.join(m['content'] for m in body['messages'] if isinstance(m['content'],str) and 'REFERENCE DATA' in m['content'])
        assert 'Cell membranes' in reference and 'recentActivity' in reference and 'An older question?' in reference
        assert 'never ask the student to choose a subject' in body['messages'][0]['content'].lower()
        output={'supported':True,'limitation':'','title':'Cell questions','cards':[{'front':f'What is membrane idea {i}?','back':'A membrane separates the cell.','explanation':'From the supplied excerpt.','citationNumbers':[1]} for i in range(3)]}
        return httpx.Response(200,json={'id':'chatcmpl-activity','object':'chat.completion','created':1,'model':body['model'],'choices':[{'index':0,'message':{'role':'assistant','content':json.dumps(output),'refusal':None},'finish_reason':'stop'}],'usage':{'prompt_tokens':100,'completion_tokens':80,'total_tokens':180}})
    transport=httpx.MockTransport(respond);async_http=httpx.AsyncClient(transport=transport);sync_http=httpx.Client(transport=transport)
    monkeypatch.setattr('langchain_openai.ChatOpenAI',lambda **kw: ChatOpenAI(**kw,http_async_client=async_http,http_client=sync_http))
    models=ChatModels(ChatSettings(_env_file=None,OPENAI_API_KEY='test-key'))
    try:
        result=await models.generate(CardsOutput,request=request,evidence=[SimpleNamespace(text='A membrane separates a cell.',citation=SimpleNamespace(locator='paragraph 1'))],stats={'input_tokens':0,'output_tokens':0},task='Create three recall questions.')
        assert len(result.cards)==3 and len(seen)==1
    finally:
        await models.close();await async_http.aclose();sync_http.close()
