"""Exercise the installed LangChain/OpenAI SDK against a mocked HTTP transport."""
import json
from types import SimpleNamespace

import httpx
import pytest
from langchain_core.messages import HumanMessage
from langchain_openai import ChatOpenAI

from app.core.chat_config import ChatSettings
from app.providers.chat_models import ChatModels
from app.schemas.chat import ChatPlan
from app.schemas.learning import AssessmentOutput, CoachingDraft
from app.schemas.study import TextOutput

pytestmark = pytest.mark.anyio

@pytest.fixture
def anyio_backend():
    return 'asyncio'

@pytest.mark.parametrize('role', ['router', 'tutor', 'study', 'assessment', 'coaching'])
async def test_every_openai_role_uses_chat_completions_with_structured_output_or_streaming(monkeypatch, role):
    requests = []
    outputs = {
        'router': {'action': 'respond', 'query': '', 'chunk_ids': [], 'clarification': '', 'response_kind': 'greeting'},
        'study': {'supported': True, 'limitation': '', 'title': 'Cell energy', 'body': 'Mitochondria supply ATP [1].'},
        'assessment': {'outcome': 'graded', 'confidence': 'medium', 'confidenceReason': 'The saved reference supports this result.', 'criteria': [{'index': 0, 'points': 1, 'reason': 'The key idea is present.', 'citationNumbers': []}], 'feedback': 'Explain one example.'},
        'coaching': {'overview': 'Revisit cell energy.', 'focusAreas': [], 'nextSteps': ['Review one note.']},
    }

    def respond(request):
        body = json.loads(request.content)
        requests.append((request.url.path, body))
        assert request.url.path == '/v1/chat/completions'
        assert request.method == 'POST'
        assert body['store'] is False
        assert 'messages' in body and 'input' not in body
        if body.get('stream'):
            base = {'id': 'chatcmpl-test', 'object': 'chat.completion.chunk', 'created': 1, 'model': body['model']}
            chunks = [
                {**base, 'choices': [{'index': 0, 'delta': {'role': 'assistant', 'content': 'Hello '}, 'finish_reason': None}]},
                {**base, 'choices': [{'index': 0, 'delta': {'content': 'from Classmate.'}, 'finish_reason': None}]},
                {**base, 'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}]},
            ]
            content = ''.join('data: '+json.dumps(chunk)+'\n\n' for chunk in chunks)+'data: [DONE]\n\n'
            return httpx.Response(200, text=content, headers={'content-type': 'text/event-stream'})
        assert body['response_format']['type'] == 'json_schema'
        return httpx.Response(200, json={
            'id': 'chatcmpl-test', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': json.dumps(outputs[role]), 'refusal': None}, 'finish_reason': 'stop'}],
            'usage': {'prompt_tokens': 20, 'completion_tokens': 10, 'total_tokens': 30},
        })

    transport = httpx.MockTransport(respond)
    async_http = httpx.AsyncClient(transport=transport)
    sync_http = httpx.Client(transport=transport)
    def client(**kwargs):
        return ChatOpenAI(**kwargs, http_async_client=async_http, http_client=sync_http)
    monkeypatch.setattr('langchain_openai.ChatOpenAI', client)
    models = ChatModels(ChatSettings(_env_file=None, chat_provider='openai', OPENAI_API_KEY='test-key'))
    stats = {'input_tokens': 0, 'output_tokens': 0}
    messages = [HumanMessage(content='Help me study.')]
    try:
        configured = models.client(role)
        assert configured.use_responses_api is False
        assert configured._use_responses_api({'tools': [{'type': 'function', 'function': {'name': 'example'}}]}) is False
        if role == 'router':
            assert isinstance(await models.plan(messages, stats), ChatPlan)
        elif role == 'tutor':
            assert ''.join([part async for part in models.stream(messages, stats)]) == 'Hello from Classmate.'
        elif role == 'study':
            result = await models.generate(TextOutput, request=SimpleNamespace(instruction='Summarize cell energy.', topic=''),
                evidence=[SimpleNamespace(text='Mitochondria supply ATP.', citation=SimpleNamespace(locator='paragraph 1'))], stats=stats, task='Write a short summary.')
            assert isinstance(result, TextOutput)
        else:
            schema = AssessmentOutput if role == 'assessment' else CoachingDraft
            assert isinstance(await models.learning(schema, packet={'example': 'Synthetic learning data'}, stats=stats, role=role, task='Return the structured result.'), schema)
        assert len(requests) == 1
    finally:
        await models.close()
        await async_http.aclose()
        sync_http.close()
